import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { catalog } from '../shared/catalog/repository.mjs';
import { publicCatalog } from '../shared/catalog/public-repository.mjs';
import { evidenceKeys } from '../shared/catalog/review.mjs';
import { handleEditor } from '../workers/editor/index.mjs';
import { occurrenceAction, occurrenceStatus } from '../shared/catalog/occurrence-grants.mjs';

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations)
    .filter((n) => n.endsWith('.sql'))
    .sort())
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  let statements = 0;
  const db = {
    prepare(sql) {
      statements++;
      return {
        bind(...args) {
          const s = sqlite.prepare(sql);
          return {
            first: async () => s.get(...args) ?? null,
            all: async () => ({ results: s.all(...args) }),
            run: async () => ({ meta: { changes: s.run(...args).changes } }),
            runSync: () => ({ meta: { changes: s.run(...args).changes } }),
          };
        },
      };
    },
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try {
        const result = stmts.map((s) => s.runSync());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = {
    EVENTS_DB: db,
    EDITOR_ENABLED: 'true',
    EDITOR_ORIGIN: 'https://editor.example.net',
    EDITOR_ACTOR_ID: 'fixture-operator',
    EDITOR_TOKEN: 'x'.repeat(43),
    EDITOR_RATE_LIMIT: { limit: async () => ({ success: true }) },
  };
  const request = (body, auth = env.EDITOR_TOKEN, overrides = {}) =>
    handleEditor(
      new Request(env.EDITOR_ORIGIN + '/editor', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      { ...env, ...overrides },
    );
  const c = catalog(db);
  let op = 0;
  const ctx = () => ({
    actorId: env.EDITOR_ACTOR_ID,
    operationId: 'fixture-op-' + ++op,
    capabilities: ['catalog:review', 'catalog:approve', 'catalog:unpublish'],
  });
  const add = (url, start) =>
    c.add(
      {
        url,
        start,
        name: 'Synthetic event',
        category: 'conference',
        format: 'online',
        source_checked_at: '2025-01-01T00:00:00Z',
        listing_permission: 'yes',
        technical_relevance: 'yes',
        public_access: 'yes',
        support: 'no',
        registration: 'unknown',
      },
      ctx(),
    );
  const approve = async (slug) => {
    const p = await c.preview(slug);
    await c.confirmReview(
      slug,
      p.version,
      p.event,
      ctx(),
      Object.fromEntries(
        evidenceKeys(p.event).map((key) => [
          key,
          { url: p.event.url, checked_at: p.event.source_checked_at },
        ]),
      ),
    );
    await c.action('approve', slug, p.version, ctx());
  };
  return { sqlite, db, c, ctx, request, add, approve, statements: () => statements };
}

test('public catalog is a fixed read-only port: never exposes editorial operations or ungranted revisions', async () => {
  const f = fixture();
  try {
    const before = f.statements();
    const reader = publicCatalog(f.db);
    const keys = ['changes', 'get', 'list', 'scholarshipReport', 'sitemapRows', 'summary'];
    for (const port of [reader, catalog(f.db, { communityOnly: true })]) {
      assert.deepEqual(Object.keys(port).sort(), keys);
      assert.equal(Object.isFrozen(port), true);
      assert.equal(port.preview, undefined);
      assert.equal(port.stats, undefined);
      assert.equal(port.add, undefined);
      assert.equal(port.emergencyUnpublish, undefined);
      assert.throws(() => {
        port.preview = f.c.preview;
      }, TypeError);
    }
    assert.equal(f.statements(), before);
    const url = 'https://events.example.net/port';
    const a = await f.add(url, '2090-01-01T10:00+09:00');
    assert.equal((await f.c.preview(a.slug)).event.url, url);
    assert.equal(await reader.get(a.slug), null);
    await f.approve(a.slug);
    f.sqlite
      .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
      .run(url, new Date().toISOString());
    assert.equal((await f.c.get(a.slug)).url, url);
    assert.equal(await reader.get(a.slug), null);
    assert.deepEqual(await reader.list(), []);
    assert.equal((await reader.summary()).counts.total, 0);
    const status = (await (await f.request({ action: 'occurrenceStatus', slug: a.slug })).json())
      .result;
    const grant = await f.request({
      action: 'grantOccurrence',
      slug: a.slug,
      version: 1,
      publishedAt: status.published_at,
      priorSequence: 0,
      operationId: 'port-grant',
    });
    assert.equal(grant.status, 200);
    assert.equal((await reader.get(a.slug)).url, url);
    assert.deepEqual(
      (await reader.list()).map((e) => e.slug),
      [a.slug],
    );
    assert.equal((await reader.summary()).counts.total, 1);
    assert.equal(
      (await f.request({ action: 'revokeOccurrence', slug: a.slug, operationId: 'port-revoke' }))
        .status,
      200,
    );
    assert.equal(await reader.get(a.slug), null);
    assert.deepEqual(await reader.list(), []);
    assert.equal((await reader.summary()).counts.total, 0);
    assert.equal((await f.c.get(a.slug)).url, url);
  } finally {
    f.sqlite.close();
  }
});

test('occurrence grants default-deny, explicitly scoped, epoch and revision guarded, revoke and replay safe', async () => {
  const f = fixture();
  try {
    const url = 'https://events.example.net/reused';
    const a = await f.add(url, '2090-01-01T10:00+09:00');
    const b = await f.add(url, '2090-02-01T10:00+09:00');
    await f.approve(a.slug);
    await f.approve(b.slug);
    f.sqlite
      .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
      .run(url, new Date().toISOString());
    const c = catalog(f.db, { communityOnly: true });
    assert.equal(await c.get(a.slug), null);
    assert.equal(await c.get(b.slug), null);
    const status = async (slug) =>
      (await (await f.request({ action: 'occurrenceStatus', slug })).json()).result;
    const sa = await status(a.slug);
    const grant = {
      action: 'grantOccurrence',
      slug: a.slug,
      version: 1,
      priorSequence: 0,
      publishedAt: sa.published_at,
      operationId: 'grant-a',
    };
    assert.equal((await f.request({ ...grant, publishedAt: '2000-01-01T00:00:00Z' })).status, 400);
    assert.equal((await f.request(grant, 'y'.repeat(43))).status, 401);
    const result = await f.request(grant);
    assert.equal(result.status, 200);
    assert.equal((await result.json()).result.version, 1);
    assert.equal((await status(a.slug)).visible, true);
    assert.ok(await c.get(a.slug));
    assert.equal(await c.get(b.slug), null);
    assert.equal((await f.request(grant)).status, 200);
    assert.equal((await f.request({ ...grant, operationId: 'stale-grant' })).status, 400);
    const revoke = { action: 'revokeOccurrence', slug: a.slug, operationId: 'revoke-a' };
    assert.equal((await f.request(revoke)).status, 200);
    assert.equal(await c.get(a.slug), null);
    assert.equal((await f.request(grant)).status, 200);
    assert.equal(await c.get(a.slug), null);
    const st = await status(a.slug);
    assert.equal(
      (
        await f.request({
          ...grant,
          priorSequence: st.sequence,
          operationId: 'normal-after-revoke',
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await f.request({
          ...grant,
          action: 'regrantOccurrence',
          priorSequence: st.sequence,
          operationId: 'intentional-regrant',
        })
      ).status,
      200,
    );
    assert.ok(await c.get(a.slug));
    await f.c.edit(
      a.slug,
      1,
      { start: '2090-01-02T10:00+09:00', source_checked_at: '2025-01-01T00:00:00Z' },
      f.ctx(),
    );
    const pending = await status(a.slug);
    assert.equal(
      (
        await f.request({
          ...grant,
          priorSequence: pending.sequence,
          operationId: 'grant-pending-draft',
        })
      ).status,
      400,
    );
    await f.approve(a.slug);
    assert.equal(await c.get(a.slug), null);
    const next = await status(a.slug);
    assert.equal(
      (await f.request({ ...grant, priorSequence: next.sequence, operationId: 'old-version' }))
        .status,
      400,
    );
    assert.equal(
      (
        await f.request({
          ...grant,
          version: 2,
          publishedAt: next.published_at,
          priorSequence: next.sequence,
          operationId: 'grant-next',
        })
      ).status,
      200,
    );
    assert.ok(await c.get(a.slug));
    assert.equal(await c.get(b.slug), null);
    await f.c.emergencyUnpublish(a.slug, f.ctx());
    assert.equal(await c.get(a.slug), null);
    assert.throws(
      () => f.sqlite.exec("UPDATE community_occurrence_actions SET action='grant'"),
      /immutable/,
    );
  } finally {
    f.sqlite.close();
  }
});

test('grant/revoke require separate approved capabilities and fail before touching D1; mismatched receipts cannot mutate', async () => {
  const f = fixture();
  try {
    const a = await f.add('https://events.example.net/a', '2090-01-01T10:00+09:00');
    const start = f.statements();
    await assert.rejects(occurrenceStatus(f.db, a.slug, { capabilities: [] }), /操作権限/);
    await assert.rejects(
      occurrenceAction(
        f.db,
        { action: 'grant', slug: a.slug },
        { ...f.ctx(), capabilities: ['catalog:review'] },
      ),
      /操作権限/,
    );
    await assert.rejects(
      occurrenceAction(
        f.db,
        { action: 'revoke', slug: a.slug },
        { ...f.ctx(), capabilities: ['catalog:approve'] },
      ),
      /操作権限/,
    );
    assert.equal(f.statements(), start);
    f.sqlite
      .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
      .run('https://events.example.net/a', new Date().toISOString());
    assert.equal(
      (
        await f.request({
          action: 'grantOccurrence',
          slug: a.slug,
          version: 1,
          publishedAt: new Date().toISOString(),
          priorSequence: 0,
          operationId: 'draft-grant',
        })
      ).status,
      400,
    );
    await f.approve(a.slug);
    const st = await occurrenceStatus(f.db, a.slug, f.ctx());
    const command = {
      action: 'grantOccurrence',
      slug: a.slug,
      version: 1,
      publishedAt: st.published_at,
      priorSequence: 0,
      operationId: 'bound-op',
    };
    assert.equal((await f.request(command)).status, 200);
    assert.equal(
      (await f.request({ ...command, publishedAt: '2000-01-01T00:00:00Z' })).status,
      400,
    );
    assert.equal(
      (await f.request({ action: 'revokeOccurrence', slug: a.slug, operationId: 'bound-op' }))
        .status,
      400,
    );
    assert.equal((await occurrenceStatus(f.db, a.slug, f.ctx())).visible, true);
  } finally {
    f.sqlite.close();
  }
});

test('independent official full-revision attestation is explicit, policy-gated and not interchangeable with Discord grants', async () => {
  const f = fixture();
  try {
    const url = 'https://organizer.example.net/independent';
    const event = {
      url,
      start: '2090-01-01T10:00+09:00',
      name: 'Independent fixture',
      category: 'conference',
      format: 'online',
      source_checked_at: '2025-01-01T00:00:00Z',
      listing_permission: 'yes',
      technical_relevance: 'yes',
      public_access: 'yes',
      support: 'no',
      registration: 'unknown',
    };
    const attest = {
      independentlyDiscovered: true,
      officialFactsOnly: true,
      termsReviewed: true,
      noPersonalData: true,
    };
    const command = {
      action: 'addIndependentOfficial',
      policyId: 'fixture-policy',
      event,
      attest,
      operationId: 'independent-add',
    };
    const request = async (a) => {
      const r = await f.request(a);
      return { status: r.status, result: (await r.json()).result };
    };
    const status = async (slug) => (await request({ action: 'occurrenceStatus', slug })).result;
    const c = catalog(f.db, { communityOnly: true });
    assert.deepEqual((await request({ action: 'independentPolicies' })).result, []);
    assert.equal((await request(command)).status, 400);
    assert.equal((await f.c.stats()).total, 0);
    f.sqlite
      .prepare('INSERT INTO independent_source_policies VALUES(?,?,?,?,?,?)')
      .run(
        'fixture-policy',
        'https://organizer.example.net',
        'https://organizer.example.net/terms',
        '2024-01-01T00:00:00.000Z',
        '2099-01-01T00:00:00.000Z',
        'manual-official-page',
      );
    assert.equal(
      (await request({ ...command, attest: { ...attest, independentlyDiscovered: false } })).status,
      400,
    );
    assert.equal(
      (
        await request({
          ...command,
          event: { ...event, url: 'https://organizer.example.net.evil.test/example' },
        })
      ).status,
      400,
    );
    assert.equal(
      (await request({ ...command, event: { ...event, discordMessageId: 'fake' } })).status,
      400,
    );
    assert.equal((await f.request(command, 'y'.repeat(43))).status, 401);
    const added = await request(command);
    assert.equal(added.status, 200);
    const { slug, proofId } = added.result;
    assert.equal((await request(command)).result.replayed, true);
    assert.equal(
      (await request({ ...command, event: { ...event, name: 'Different' } })).status,
      400,
    );
    assert.equal((await request({ ...command, operationId: 'different-op' })).status, 400);
    assert.equal((await f.c.stats()).total, 1);
    assert.equal(await c.get(slug), null);
    assert.equal(
      (
        await request({
          action: 'grantIndependentOfficial',
          slug,
          version: 1,
          priorSequence: 0,
          publishedAt: new Date().toISOString(),
          proofId,
          operationId: 'premature',
        })
      ).status,
      400,
    );
    await f.approve(slug);
    const s = await status(slug);
    assert.equal(s.valid_independent_proof_id, proofId);
    f.sqlite
      .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
      .run(url, new Date().toISOString());
    const grant = {
      action: 'grantIndependentOfficial',
      slug,
      version: 1,
      priorSequence: 0,
      publishedAt: s.published_at,
      proofId,
      operationId: 'independent-grant',
    };
    // Even an explicit shared grant cannot launder an independent-source revision.
    const { proofId: _proof, ...shared } = grant;
    assert.equal(
      (await request({ ...shared, action: 'grantOccurrence', operationId: 'shared-bypass' }))
        .status,
      400,
    );
    const b = await f.add(url, '2090-02-01T10:00+09:00');
    await f.approve(b.slug);
    assert.equal(
      (
        await request({
          ...grant,
          slug: b.slug,
          publishedAt: (await status(b.slug)).published_at,
          operationId: 'borrow-proof',
        })
      ).status,
      400,
    );
    const race = await Promise.all([request(grant), request({ ...grant, operationId: 'racer' })]);
    assert.deepEqual(race.map((x) => x.status).sort(), [200, 400]);
    const accepted = race[0].status === 200 ? grant : { ...grant, operationId: 'racer' };
    assert.ok(await c.get(slug));
    assert.equal(await c.get(b.slug), null);
    assert.equal(Object.hasOwn(await c.get(slug), 'proofId'), false);
    assert.equal(
      (await request({ action: 'revokeOccurrence', slug, operationId: 'independent-revoke' }))
        .status,
      200,
    );
    assert.equal(await c.get(slug), null);
    assert.equal((await request(accepted)).result.replayed, true);
    assert.equal(await c.get(slug), null);
    const s2 = await status(slug);
    assert.equal(
      (
        await request({
          ...grant,
          action: 'grantIndependentOfficial',
          priorSequence: s2.sequence,
          operationId: 'normal-revive',
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await request({
          ...grant,
          action: 'regrantIndependentOfficial',
          priorSequence: s2.sequence,
          operationId: 'intentional-regrant',
        })
      ).status,
      200,
    );
    // Complete new independently sourced revision, not patch/implicit source carry-over.
    assert.equal(
      (
        await request({
          ...command,
          action: 'replaceIndependentOfficial',
          slug,
          version: 1,
          event: { ...event, start: '2090-05-01T10:00+09:00' },
          operationId: 'wrong-identity',
        })
      ).status,
      400,
    );
    const replace = await request({
      ...command,
      action: 'replaceIndependentOfficial',
      slug,
      version: 1,
      event: { ...event, name: 'Independent changed' },
      operationId: 'replace-independent',
    });
    assert.equal(replace.status, 200);
    assert.equal(replace.result.version, 2);
    await f.approve(slug);
    const s3 = await status(slug);
    assert.equal(await c.get(slug), null);
    assert.equal(
      (await request({ ...grant, priorSequence: s3.sequence, operationId: 'old-proof' })).status,
      400,
    );
    assert.equal(
      (
        await request({
          ...grant,
          version: 2,
          publishedAt: s3.published_at,
          priorSequence: s3.sequence,
          proofId: replace.result.proofId,
          operationId: 'new-proof-grant',
        })
      ).status,
      200,
    );
    assert.ok(await c.get(slug));
    const stopPolicy = {
      action: 'revokeIndependentPolicy',
      policyId: 'fixture-policy',
      operationId: 'policy-stop',
    };
    assert.equal((await request(stopPolicy)).status, 200);
    assert.equal((await request(stopPolicy)).result.replayed, true);
    assert.equal(await c.get(slug), null);
    assert.deepEqual(await c.changes(slug, 2), []);
    await f.c.edit(
      slug,
      2,
      { name: 'Ordinary patch after independent', source_checked_at: '2025-01-01T00:00:00Z' },
      f.ctx(),
    );
    await f.approve(slug);
    const patched = await status(slug);
    assert.ok(patched.independent_required);
    assert.equal(
      (
        await request({
          ...shared,
          action: 'grantOccurrence',
          version: 3,
          publishedAt: patched.published_at,
          priorSequence: patched.sequence,
          operationId: 'patch-source-laundering',
        })
      ).status,
      400,
    );
    assert.equal(await c.get(slug), null);
    assert.equal(
      (
        await request({
          ...command,
          action: 'replaceIndependentOfficial',
          slug,
          version: 3,
          operationId: 'revoked-policy-edit',
        })
      ).status,
      400,
    );
    assert.throws(
      () => f.sqlite.exec('DELETE FROM independent_source_policy_revocations'),
      /immutable/,
    );
    // A newly reviewed policy and complete new proof can intentionally publish;
    // old revoked-policy revisions must stay absent from public change history.
    f.sqlite
      .prepare('INSERT INTO independent_source_policies VALUES(?,?,?,?,?,?)')
      .run(
        'new-fixture-policy',
        'https://organizer.example.net',
        'https://organizer.example.net/new-terms',
        '2024-01-01T00:00:00.000Z',
        '2099-01-01T00:00:00.000Z',
        'manual-official-page',
      );
    const renewed = await request({
      ...command,
      action: 'replaceIndependentOfficial',
      slug,
      version: 3,
      policyId: 'new-fixture-policy',
      operationId: 'renewed-policy-independent',
      event: { ...event, name: 'New review independent' },
    });
    assert.equal(renewed.status, 200);
    await f.approve(slug);
    const newState = await status(slug);
    const newGrant = await request({
      ...grant,
      version: 4,
      proofId: renewed.result.proofId,
      publishedAt: newState.published_at,
      priorSequence: newState.sequence,
      operationId: 'renewed-policy-grant',
    });
    assert.equal(newGrant.status, 200);
    assert.ok(await c.get(slug));
    assert.deepEqual(
      (await c.changes(slug, 4)).map((x) => x.revision),
      [4],
    );
    // Legacy shared evidence still works for the other occurrence, with explicit permission.
    const sb = await status(b.slug);
    assert.equal(
      (
        await request({
          action: 'grantOccurrence',
          slug: b.slug,
          version: 1,
          publishedAt: sb.published_at,
          priorSequence: 0,
          operationId: 'legitimate-shared',
        })
      ).status,
      200,
    );
    assert.ok(await c.get(b.slug));
  } finally {
    f.sqlite.close();
  }
});

test('independent proof cannot use mixed factual citations or expired policy; capability guards precede DB access', async () => {
  const f = fixture();
  try {
    const { createIndependentOfficial, independentPolicies, revokeIndependentPolicy } =
      await import('../shared/catalog/independent-official.mjs');
    const statements = f.statements(),
      noAccess = { ...f.ctx(), capabilities: [] };
    await assert.rejects(createIndependentOfficial(f.db, {}, noAccess), /操作権限/);
    await assert.rejects(independentPolicies(f.db, noAccess), /操作権限/);
    await assert.rejects(revokeIndependentPolicy(f.db, 'fixture-policy', noAccess), /操作権限/);
    assert.equal(f.statements(), statements);
    const url = 'https://organizer.example.net/event';
    const input = {
      action: 'addIndependentOfficial',
      policyId: 'expired',
      event: {
        url,
        name: 'Independent synthetic',
        start: '2090-01-01T10:00+09:00',
        category: 'conference',
        format: 'online',
        listing_permission: 'yes',
        technical_relevance: 'yes',
        source_checked_at: '2025-01-01T00:00:00Z',
        public_access: 'yes',
        support: 'no',
      },
      attest: {
        independentlyDiscovered: true,
        officialFactsOnly: true,
        termsReviewed: true,
        noPersonalData: true,
      },
      operationId: 'independent-mixed',
    };
    const source = (id, expiry) =>
      f.sqlite
        .prepare('INSERT INTO independent_source_policies VALUES(?,?,?,?,?,?)')
        .run(
          id,
          'https://organizer.example.net',
          'https://organizer.example.net/terms',
          '2024-01-01T00:00:00.000Z',
          expiry,
          'manual-official-page',
        );
    source('expired', '2025-12-01T00:00:00.000Z');
    assert.equal((await f.request(input)).status, 400);
    source('valid', '2099-01-01T00:00:00.000Z');
    assert.equal(
      (
        await f.request({
          ...input,
          policyId: 'valid',
          event: { ...input.event, description: 'https://sub.discord.com/messages/foo' },
        })
      ).status,
      400,
    );
    const response = await f.request({ ...input, policyId: 'valid' });
    assert.equal(response.status, 200);
    const { slug, proofId } = (await response.json()).result;
    const p = await f.c.preview(slug);
    const mixed = Object.fromEntries(
      evidenceKeys(p.event).map((k) => [
        k,
        {
          url: k === 'name' ? 'https://different.example.net/source' : url,
          checked_at: p.event.source_checked_at,
        },
      ]),
    );
    await f.c.confirmReview(slug, 1, p.event, f.ctx(), mixed);
    await f.c.action('approve', slug, 1, f.ctx());
    const st = await occurrenceStatus(f.db, slug, f.ctx());
    assert.equal(st.valid_independent_proof_id, null);
    assert.equal(
      (
        await f.request({
          action: 'grantIndependentOfficial',
          slug,
          version: 1,
          proofId,
          priorSequence: 0,
          publishedAt: st.published_at,
          operationId: 'mixed-grant',
        })
      ).status,
      400,
    );
    assert.equal(await catalog(f.db, { communityOnly: true }).get(slug), null);
  } finally {
    f.sqlite.close();
  }
});

test('independent publication rejects recognizable contacts, credentials and Discord identifiers in every submitted public string', async () => {
  const f = fixture();
  try {
    const base = 'https://organizer.example.net/event?year=2090';
    const event = {
      url: base,
      name: 'Go & Kotlin',
      start: '2090-01-01T10:00+09:00',
      category: 'conference',
      format: 'online',
      listing_permission: 'yes',
      technical_relevance: 'yes',
      source_checked_at: '2025-01-01T00:00:00Z',
      support: 'yes',
      scholarship_programs: [{ id: 'travel', name: 'Travel', url: base }],
    };
    const command = {
      action: 'addIndependentOfficial',
      policyId: 'test-policy',
      event,
      attest: {
        independentlyDiscovered: true,
        officialFactsOnly: true,
        termsReviewed: true,
        noPersonalData: true,
      },
      operationId: 'private-string-test',
    };
    f.sqlite
      .prepare('INSERT INTO independent_source_policies VALUES(?,?,?,?,?,?)')
      .run(
        'test-policy',
        'https://organizer.example.net',
        'https://organizer.example.net/terms',
        '2024-01-01T00:00:00.000Z',
        '2099-01-01T00:00:00.000Z',
        'manual-official-page',
      );
    for (const fields of [
      { description: 'Contact demo@example.net <@123456789012345678>' },
      { name: 'Talk <#123456789012345678>' },
      { location: 'Another <@&123456789012345678>' },
      { organizer: 'contact＠example．net' },
      { venue_name: 'Help desk 090-1234-5678' },
      { support_details: 'id 123456789012345678' },
      {
        url: 'https://organizer.example.net/events?email=demo%40example.net',
        scholarship_programs: [],
        support: 'no',
      },
      {
        url: 'https://organizer.example.net/events/123456789012345678',
        scholarship_programs: [],
        support: 'no',
      },
      {
        url: 'https://organizer.example.net/events?token=synthetic-secret',
        scholarship_programs: [],
        support: 'no',
      },
      { description: 'https://organizer.example.net/events?message_id=12345' },
      { description: 'Encoded demo%40example.net' },
      {
        description:
          'https://organizer.example.net/event?ref=https%3A%2F%2Forganizer.example.net%2Fhidden%3Ftoken%3Dx',
      },
      { description: '50% off; contact alice%40example.net' },
      { description: '50% off; contact alice&#64;example&#46;net' },
      { description: 'Bad encoding %ZZ%FF; alice%40example.net' },
      {
        url: 'https://organizer.example.net/event?ref=abc%40example.net&discount=50%',
        scholarship_programs: [],
        support: 'no',
      },

      {
        scholarship_programs: [
          { id: 'travel', name: 'Travel', url: base, eligibility: 'Ask demo@example.net' },
        ],
      },
    ]) {
      const result = await f.request({ ...command, event: { ...event, ...fields } });
      assert.equal(result.status, 400, JSON.stringify(fields));
      assert.equal((await f.c.stats()).total, 0);
    }
    const accepted = await f.request(command);
    assert.equal(
      accepted.status,
      200,
      'Legitimate event query/year and ordinary facts must remain usable',
    );
    const { slug } = (await accepted.json()).result;
    assert.equal(await catalog(f.db, { communityOnly: true }).get(slug), null);

    // Synthetic pre-fix record bypasses the service to demonstrate that a
    // previously prepared private payload is rejected again at grant time.
    const old = await f.c.add(
      {
        ...event,
        url: 'https://organizer.example.net/old?ref=abc%40example.net&discount=50%',
        name: 'Old private fixture',
        description: '50% off; contact alice%40example.net',
        support: 'no',
        scholarship_programs: [],
      },
      f.ctx(),
    );
    const r = f.sqlite
      .prepare(
        'SELECT e.id,r.operation_id FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=1 WHERE e.slug=?',
      )
      .get(old.slug);
    f.sqlite
      .prepare('INSERT INTO independent_official_attestations VALUES(?,?,?,?,?,?,?,1)')
      .run(
        'old-private-proof',
        r.id,
        1,
        'test-policy',
        'https://organizer.example.net/old?ref=abc%40example.net&discount=50%',
        r.operation_id,
        '2025-01-01T00:00:00.000Z',
      );
    await f.approve(old.slug);
    const st = await occurrenceStatus(f.db, old.slug, f.ctx());
    const denial = await f.request({
      action: 'grantIndependentOfficial',
      slug: old.slug,
      version: 1,
      priorSequence: 0,
      publishedAt: st.published_at,
      proofId: 'old-private-proof',
      operationId: 'old-private-grant',
    });
    assert.equal(denial.status, 400);
    const pub = catalog(f.db, { communityOnly: true });
    assert.equal(await pub.get(old.slug), null);
    assert.deepEqual(await pub.changes(old.slug, 1), []);
    // A literal percent in an otherwise valid official URL/description is OK.
    const normalUrl = 'https://organizer.example.net/event?discount=50%';
    const normal = await f.request({
      ...command,
      operationId: 'valid-percent-create',
      event: {
        ...event,
        url: normalUrl,
        description: 'Early bird 50% off',
        scholarship_programs: [],
        support: 'no',
        start: '2090-04-01T10:00+09:00',
      },
    });
    assert.equal(normal.status, 200);
    const valid = (await normal.json()).result;
    await f.approve(valid.slug);
    const validState = await occurrenceStatus(f.db, valid.slug, f.ctx());
    assert.equal(
      (
        await f.request({
          action: 'grantIndependentOfficial',
          slug: valid.slug,
          version: 1,
          publishedAt: validState.published_at,
          priorSequence: 0,
          proofId: valid.proofId,
          operationId: 'valid-percent-grant',
        })
      ).status,
      200,
    );
    assert.equal((await pub.get(valid.slug)).url, normalUrl);
  } finally {
    f.sqlite.close();
  }
});

test('independent manual-only history blocks all auto source transports before grant, after revoke, and after ordinary edit', async () => {
  const f = fixture();
  try {
    const { checkSources, checkScholarshipSources } =
      await import('../workers/publisher/maintenance.mjs');
    const { execute } = await import('../workers/publisher/index.mjs');
    const { executeTool } = await import('../shared/mcp/server.mjs');
    const url = 'https://organizer.example.net/manual-event';
    const event = {
      url,
      name: 'Independent manual fixture',
      address_country: 'JP',
      start: '2090-01-01T10:00+09:00',
      category: 'conference',
      format: 'online',
      listing_permission: 'yes',
      technical_relevance: 'yes',
      source_checked_at: '2025-01-01T00:00:00Z',
      support: 'yes',
      scholarship_programs: [{ id: 'travel', name: 'Travel', url }],
    };
    f.sqlite
      .prepare('INSERT INTO independent_source_policies VALUES(?,?,?,?,?,?)')
      .run(
        'manual-policy',
        'https://organizer.example.net',
        'https://organizer.example.net/terms',
        '2024-01-01T00:00:00.000Z',
        '2099-01-01T00:00:00.000Z',
        'manual-official-page',
      );
    const added = await f.request({
      action: 'addIndependentOfficial',
      policyId: 'manual-policy',
      event,
      attest: {
        independentlyDiscovered: true,
        officialFactsOnly: true,
        termsReviewed: true,
        noPersonalData: true,
      },
      operationId: 'manual-only',
    });
    assert.equal(added.status, 200);
    const { slug, proofId } = (await added.json()).result;
    const env = {
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SCHOLARSHIP_CHECK_ENABLED: 'true',
      EVENTS_DB: f.db,
      SOURCE_RULES: JSON.stringify([{ origin: 'https://organizer.example.net', pathPrefix: '/' }]),
    };
    const calls = [];
    const mock = async (input) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify({
          '@type': 'Event',
          name: 'Ordinary shared fixture',
          startDate: '2090-02-01T10:00+09:00',
        }),
        { headers: { 'Content-Type': 'application/json' } },
      );
    };
    const interaction = { id: 'fixture-refresh', member: { user: { id: 'fixture-operator' } } };
    const assertNoFetch = async () => {
      const before = calls.length;
      assert.deepEqual(await checkSources(env, mock), []);
      assert.deepEqual(await checkScholarshipSources(env, mock), []);
      await assert.rejects(
        execute({ name: 'refresh', opts: { id: slug } }, interaction, f.db, env, mock),
        /手動確認のみ/,
      );
      assert.equal(calls.length, before);
    };
    await assertNoFetch();
    await f.approve(slug);
    await assertNoFetch();
    const s = await occurrenceStatus(f.db, slug, f.ctx());
    const mcpSearch = () => executeTool('search_events', {}, f.db, null);
    const mcpDetails = () => executeTool('get_event_details', { slug }, f.db, null);
    assert.deepEqual((await mcpSearch()).structuredContent.events, []);
    assert.equal((await mcpDetails()).isError, true);
    assert.equal(
      (
        await f.request({
          action: 'grantIndependentOfficial',
          slug,
          version: 1,
          publishedAt: s.published_at,
          priorSequence: 0,
          proofId,
          operationId: 'manual-grant',
        })
      ).status,
      200,
    );
    await assertNoFetch();
    const search = await mcpSearch();
    const detail = await mcpDetails();
    assert.deepEqual(
      search.structuredContent.events.map((e) => e.slug),
      [slug],
    );
    assert.equal(detail.structuredContent.event.slug, slug);
    assert.equal(search.structuredContent.limitations[0], detail.structuredContent.limitations[0]);
    assert.match(
      search.structuredContent.limitations[0],
      /attested shared official URL or a current reviewed independent official source policy and matching proof/,
    );
    assert.equal(
      (await f.request({ action: 'revokeOccurrence', slug, operationId: 'manual-revoke' })).status,
      200,
    );
    assert.deepEqual((await mcpSearch()).structuredContent.events, []);
    assert.equal((await mcpDetails()).isError, true);
    await assertNoFetch();
    await f.c.edit(
      slug,
      1,
      { name: 'Ordinary patch after independent', source_checked_at: '2025-01-01T00:00:00Z' },
      f.ctx(),
    );
    await f.approve(slug);
    await assertNoFetch();
    assert.equal(
      (
        await f.request({
          action: 'revokeIndependentPolicy',
          policyId: 'manual-policy',
          operationId: 'manual-policy-stop',
        })
      ).status,
      200,
    );
    await assertNoFetch();
    assert.equal(calls.length, 0);
    // Separate ordinary event remains eligible under existing SOURCE_RULES.
    const sharedUrl = 'https://organizer.example.net/ordinary';
    const shared = await f.c.add(
      {
        ...event,
        url: sharedUrl,
        name: 'Ordinary shared fixture',
        start: '2090-02-01T10:00+09:00',
        scholarship_programs: [{ id: 'travel', name: 'Travel', url: sharedUrl }],
      },
      f.ctx(),
    );
    await f.approve(shared.slug);
    assert.deepEqual(await checkSources(env, mock), ['match']);
    assert.deepEqual(await checkScholarshipSources(env, mock), ['baseline']);
    await execute({ name: 'refresh', opts: { id: shared.slug } }, interaction, f.db, env, mock);
    assert.equal(calls.length, 3);
    assert.ok(calls.every((x) => x === sharedUrl));
  } finally {
    f.sqlite.close();
  }
});

test('independent conversion during an old authorized fetch prevents automatic retry and observation carryover', async () => {
  const f = fixture();
  try {
    const { checkSources, checkScholarshipSources } =
      await import('../workers/publisher/maintenance.mjs');
    const env = {
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SCHOLARSHIP_CHECK_ENABLED: 'true',
      EVENTS_DB: f.db,
      SOURCE_RULES: JSON.stringify([{ origin: 'https://organizer.example.net', pathPrefix: '/' }]),
    };
    f.sqlite
      .prepare('INSERT INTO independent_source_policies VALUES(?,?,?,?,?,?)')
      .run(
        'manual-policy',
        'https://organizer.example.net',
        'https://organizer.example.net/terms',
        '2024-01-01T00:00:00.000Z',
        '2099-01-01T00:00:00.000Z',
        'manual-official-page',
      );
    for (const [i, check] of [checkSources, checkScholarshipSources].entries()) {
      const url = 'https://organizer.example.net/race-' + i;
      const event = {
        url,
        name: 'Synthetic race event',
        start: '2090-01-01T10:00+09:00',
        category: 'conference',
        format: 'online',
        listing_permission: 'yes',
        technical_relevance: 'yes',
        source_checked_at: '2025-01-01T00:00:00Z',
        support: 'yes',
        scholarship_programs: [{ id: 'travel', name: 'Travel', url }],
      };
      const old = await f.c.add(event, f.ctx());
      await f.approve(old.slug);
      let started,
        finish,
        calls = 0;
      const startedPromise = new Promise((resolve) => {
        started = resolve;
      });
      const response = new Promise((resolve) => {
        finish = resolve;
      });
      const pending = check(env, async () => {
        calls++;
        started();
        return response;
      });
      await startedPromise;
      const conversion = await f.request({
        action: 'replaceIndependentOfficial',
        slug: old.slug,
        version: 1,
        policyId: 'manual-policy',
        event,
        attest: {
          independentlyDiscovered: true,
          officialFactsOnly: true,
          termsReviewed: true,
          noPersonalData: true,
        },
        operationId: 'conversion-' + i,
      });
      assert.equal(conversion.status, 200);
      await f.approve(old.slug);
      finish(new Response('synthetic old result', { headers: { 'Content-Type': 'text/html' } }));
      assert.deepEqual(await pending, ['superseded']);
      assert.equal(calls, 1);
      const id = f.sqlite.prepare('SELECT id FROM events WHERE slug=?').get(old.slug).id;
      assert.equal(
        f.sqlite.prepare('SELECT count(*) AS count FROM source_checks WHERE event_id=?').get(id)
          .count,
        0,
      );
      assert.equal(
        f.sqlite
          .prepare('SELECT count(*) AS count FROM scholarship_source_checks WHERE event_id=?')
          .get(id).count,
        0,
      );
    }
  } finally {
    f.sqlite.close();
  }
});

test('independent creation and grant reject ambiguous private source routes without invalidating legitimate public URLs', async () => {
  const f = fixture();
  try {
    const origin = 'https://organizer.example.net';
    const event = {
      url: origin + '/events/public',
      name: 'Synthetic source route fixture',
      start: '2090-01-20T10:00+09:00',
      category: 'conference',
      format: 'online',
      source_checked_at: '2025-01-01T00:00:00Z',
      listing_permission: 'yes',
      technical_relevance: 'yes',
      public_access: 'yes',
      support: 'no',
      registration: 'unknown',
    };
    const command = {
      action: 'addIndependentOfficial',
      policyId: 'route-policy',
      event,
      attest: {
        independentlyDiscovered: true,
        officialFactsOnly: true,
        termsReviewed: true,
        noPersonalData: true,
      },
      operationId: 'route-create',
    };
    const policy = (id, host, terms) =>
      f.sqlite
        .prepare('INSERT INTO independent_source_policies VALUES(?,?,?,?,?,?)')
        .run(
          id,
          host,
          terms,
          '2024-01-01T00:00:00.000Z',
          '2099-01-01T00:00:00.000Z',
          'manual-official-page',
        );
    policy('route-policy', origin, origin + '/terms');
    const deniedPaths = [
      '/events/%61pi_key/secretValue',
      '/events/%61ccess_token/secretValue',
      '/events/share_token/secretValue',
      '/events/API-KEY/secretValue',
      '/events/event;token=secretValue',
      '/events/%2570rivate/item',
      '/events/%2Fprivate/item',
      '/events/[x]/%61pi_key/secretValue',
      '/events/[x]/access_token/secretValue',
      '/events/[x]/safe;token=secretValue',
      '/events/item;',
    ];
    for (const [i, path] of deniedPaths.entries()) {
      const url = origin + path;
      const before = f.statements();
      const denied = await f.request({
        ...command,
        operationId: 'route-deny-' + i,
        event: { ...event, url },
      });
      assert.equal(denied.status, 400, path);
      assert.equal(f.statements(), before, 'reject before DB');
      // A previously prepared immutable independent revision (e.g. staged
      // before this correction) must also fail the independent grant check.
      const old = await f.c.add({ ...event, url }, f.ctx());
      const row = f.sqlite
        .prepare(
          'SELECT e.id,r.operation_id FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=1 WHERE e.slug=?',
        )
        .get(old.slug);
      const proofId = 'old-route-proof-' + i;
      f.sqlite
        .prepare('INSERT INTO independent_official_attestations VALUES(?,?,?,?,?,?,?,1)')
        .run(
          proofId,
          row.id,
          1,
          command.policyId,
          url,
          row.operation_id,
          '2025-01-01T00:00:00.000Z',
        );
      await f.approve(old.slug);
      const s = await occurrenceStatus(f.db, old.slug, f.ctx());
      const grant = await f.request({
        action: 'grantIndependentOfficial',
        slug: old.slug,
        version: 1,
        priorSequence: 0,
        publishedAt: s.published_at,
        proofId,
        operationId: 'old-route-grant-' + i,
      });
      assert.equal(grant.status, 400, path);
      assert.equal(await publicCatalog(f.db).get(old.slug), null);
    }
    for (const field of ['support_url', 'program']) {
      const url = origin + '/events/[x]/%61pi_key/secretValue';
      const before = f.statements();
      const bad = await f.request({
        ...command,
        operationId: 'typed-route-' + field,
        event: {
          ...event,
          support: 'yes',
          ...(field === 'support_url'
            ? { support_url: url }
            : { scholarship_programs: [{ id: 'travel', name: 'Travel', url }] }),
        },
      });
      assert.equal(bad.status, 400);
      assert.equal(f.statements(), before);
    }
    const ordinary = await f.request({
      ...command,
      event: { ...event, url: origin + '/events/[x]/%E6%97%A5%E6%9C%AC?year=2090' },
    });
    assert.equal(ordinary.status, 200);
    const { slug } = (await ordinary.json()).result;
    assert.equal(
      (
        await f.request({
          ...command,
          action: 'replaceIndependentOfficial',
          slug,
          version: 1,
          operationId: 'route-replace',
          event: {
            ...event,
            url: origin + '/events/[x]/%E6%97%A5%E6%9C%AC?year=2090',
            description: origin + '/events/%61pi_key/secretValue',
          },
        })
      ).status,
      400,
    );
    // The already researched Stats source's canonical path is accepted by a
    // synthetic policy fixture only; no real authorization or request here.
    const statsUrl = 'https://www.stat.go.jp/rikatsuyou/training/';
    policy(
      'synthetic-statistics-policy',
      'https://www.stat.go.jp',
      'https://www.stat.go.jp/info/riyou.html',
    );
    const response = await f.request({
      ...command,
      policyId: 'synthetic-statistics-policy',
      operationId: 'route-stats',
      event: { ...event, url: statsUrl, start: '2027-01-14T18:00+09:00' },
    });
    assert.equal(response.status, 200);
    const stats = (await response.json()).result;
    await f.approve(stats.slug);
    const st = await occurrenceStatus(f.db, stats.slug, f.ctx());
    const grant = await f.request({
      action: 'grantIndependentOfficial',
      slug: stats.slug,
      version: 1,
      priorSequence: 0,
      publishedAt: st.published_at,
      proofId: stats.proofId,
      operationId: 'route-stats-grant',
    });
    assert.equal(grant.status, 200);
    assert.equal((await publicCatalog(f.db).get(stats.slug)).url, statsUrl);
  } finally {
    f.sqlite.close();
  }
});
