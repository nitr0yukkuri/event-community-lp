import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { catalog } from '../shared/catalog/repository.mjs';
import { evidenceKeys } from '../shared/catalog/review.mjs';
import { handleEditor } from '../workers/editor/index.mjs';
import { handleSite } from '../workers/site/index.mjs';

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

test('private identity lookup preserves meaning-bearing query/path and historical reservations', async () => {
  const f = fixture();
  try {
    const url = 'https://events.example.net/conference?event=1';
    const first = await f.add(url + '&utm_source=discord#section', '2090-01-01T10:00+09:00');
    await f.approve(first.slug);
    await f.c.edit(first.slug, 1, { start: '2090-01-02T10:00+09:00' }, f.ctx());
    const second = await f.add(url, '2090-01-03T10:00+09:00');
    await f.c.action('reject', second.slug, 1, f.ctx());
    const stopped = await f.add(url, '2090-01-04T10:00+09:00');
    await f.approve(stopped.slug);
    await f.c.emergencyUnpublish(stopped.slug, f.ctx());
    await f.add('https://events.example.net/conference?event=2', '2090-01-01T10:00+09:00');
    await f.add('https://events.example.net/conference-next?event=1', '2090-01-01T10:00+09:00');
    await assert.rejects(f.add(url, '2090-01-01T01:00:00Z'), /登録済み/);
    const before = f.sqlite.prepare('SELECT total_changes() AS n').get().n;
    const response = await f.request({
      action: 'identityMatches',
      url: url + '&gclid=ad#about',
      start: '2090-01-01T01:00:00Z',
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const { result } = await response.json();
    assert.equal(result.requested_start_at, '2090-01-01T01:00:00.000Z');
    assert.equal(result.truncated, false);
    assert.deepEqual(
      result.matches.map((r) => [r.slug, r.state, r.match]),
      [
        [first.slug, 'REVIEW', 'same_start'],
        [first.slug, 'REVIEW', 'same_url'],
        [second.slug, 'REJECTED', 'same_url'],
        [stopped.slug, 'UNPUBLISHED', 'same_url'],
      ],
    );
    assert.deepEqual(result.matches[0], {
      slug: first.slug,
      state: 'REVIEW',
      match: 'same_start',
      reserved_start_at: '2090-01-01T01:00:00.000Z',
      head_version: 2,
      head_start_at: '2090-01-02T01:00:00.000Z',
      published_version: 1,
      published_start_at: '2090-01-01T01:00:00.000Z',
    });
    assert.equal(f.sqlite.prepare('SELECT total_changes() AS n').get().n, before);
    const other = await f.request({
      action: 'identityMatches',
      url: 'https://events.example.net/conference?event=2',
    });
    assert.equal((await other.json()).result.matches.length, 1);
    const empty = await f.request({
      action: 'identityMatches',
      url: 'https://events.example.net/conference',
    });
    assert.deepEqual((await empty.json()).result.matches, []);
  } finally {
    f.sqlite.close();
  }
});

test('identity lookup is bounded, exact reservation wins over earlier dates, no extra private fields', async () => {
  const f = fixture();
  try {
    const url = 'https://events.example.net/reused';
    let last;
    for (let day = 1; day <= 24; day++)
      last = await f.add(url, '2090-01-' + String(day).padStart(2, '0') + 'T10:00+09:00');
    const result = (
      await (
        await f.request({ action: 'identityMatches', url, start: '2090-01-24T01:00:00Z' })
      ).json()
    ).result;
    assert.equal(result.truncated, true);
    assert.equal(result.matches.length, 20);
    assert.equal(result.matches[0].slug, last.slug);
    assert.equal(result.matches[0].match, 'same_start');
    assert.equal(new Set(result.matches.map((r) => r.slug)).size, 20);
    for (const match of result.matches)
      assert.deepEqual(Object.keys(match).sort(), [
        'head_start_at',
        'head_version',
        'match',
        'published_start_at',
        'published_version',
        'reserved_start_at',
        'slug',
        'state',
      ]);
  } finally {
    f.sqlite.close();
  }
});

test('identity action rejects unauthorized or invalid queries without touching D1 and has no public route', async () => {
  const f = fixture();
  try {
    const n = f.statements();
    const valid = { action: 'identityMatches', url: 'https://events.example.net/conference' };
    assert.equal((await f.request(valid, 'y'.repeat(43))).status, 401);
    assert.equal((await f.request(valid, undefined, { EDITOR_ENABLED: 'false' })).status, 404);
    assert.equal((await f.request({ ...valid, limit: 10000 })).status, 400);
    assert.equal(
      (await f.request({ ...valid, url: 'https://events.example.net/conf?token=secret' })).status,
      400,
    );
    assert.equal((await f.request({ ...valid, start: '2090-01-01T00:00' })).status, 400);
    assert.equal(f.statements(), n);
    // Valid URL syntax can include punctuation resembling SQL or LIKE
    // patterns. It is bound literally, not interpreted as a query.
    const literal = await f.add(
      "https://events.example.net/conf%25_a' OR 1=1",
      '2090-01-01T10:00+09:00',
    );
    await f.add('https://events.example.net/conf%25Xa', '2090-01-01T10:00+09:00');
    const response = await f.request({
      ...valid,
      url: "https://events.example.net/conf%25_a' OR 1=1",
    });
    assert.equal(response.status, 200);
    assert.deepEqual(
      (await response.json()).result.matches.map((m) => m.slug),
      [literal.slug],
    );
    assert.equal(
      (
        await handleSite(
          new Request('https://site.example.net/editor', {
            method: 'POST',
            body: JSON.stringify(valid),
          }),
          {},
        )
      ).status,
      405,
    );
  } finally {
    f.sqlite.close();
  }
});
