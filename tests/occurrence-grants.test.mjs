import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { catalog } from '../shared/catalog/repository.mjs';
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
