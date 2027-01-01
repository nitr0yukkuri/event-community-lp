import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleCommunityShare } from '../workers/community-ingress/index.mjs';
import { discovery } from '../shared/discovery/candidates.mjs';

const url = 'https://events.example.net/atomic-a';
const other = 'https://events.example.net/atomic-b';
const policy = JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]);
const at = '2027-01-01T00:00:00.000Z';
function fixture({ competitor = false } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  for (const migration of readdirSync('migrations')
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort())
    sqlite.exec(readFileSync('migrations/' + migration, 'utf8'));
  let filled = false;
  function fillLastSlot() {
    if (!competitor || filled) return;
    filled = true;
    sqlite.prepare('INSERT INTO community_shared_urls VALUES(?,?)').run(other, at);
  }
  const db = {
    withSession: () => db,
    prepare(sql) {
      return {
        bind(...args) {
          const st = sqlite.prepare(sql);
          return {
            first: async () => st.get(...args) ?? null,
            run: async () => {
              if (/^INSERT INTO discovery_candidates/.test(sql)) fillLastSlot();
              return { meta: { changes: st.run(...args).changes } };
            },
            runSync: () =>
              /^SELECT/i.test(sql)
                ? { results: st.all(...args) }
                : { meta: { changes: st.run(...args).changes } },
          };
        },
      };
    },
    async batch(statements) {
      // A competing receipt commits before this transaction begins, not inside it.
      fillLastSlot();
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((s) => s.runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
  const env = {
    EVENTS_DB: db,
    SHARE_ENABLED: 'true',
    ACK_OPERATOR_ONLY_SHARING: 'true',
    SHARE_ORIGIN: 'https://share.example.net',
    SHARE_GUILD_ID: '123456789012345678',
    SHARE_CHANNEL_IDS: '123456789012345679',
    SHARE_TOKEN: 'x'.repeat(43),
    SHARE_RATE_LIMIT: { limit: async () => ({ success: true }) },
    SOURCE_RULES: policy,
  };
  const post = (target = url) =>
    handleCommunityShare(
      new Request(env.SHARE_ORIGIN + '/share', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env.SHARE_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guild_id: env.SHARE_GUILD_ID,
          channel_id: env.SHARE_CHANNEL_IDS,
          url: target,
        }),
      }),
      env,
    );
  return { sqlite, db, post };
}
const count = (db, table) => db.prepare('SELECT count(*) AS n FROM ' + table).get().n;
const seedShares = (db, n) =>
  db
    .prepare(
      "WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<?) INSERT INTO community_shared_urls SELECT 'https://seed.example.net/event/'||n,? FROM nums",
    )
    .run(n, at);
function assertNoPublic(db) {
  for (const table of [
    'events',
    'public_events',
    'community_events',
    'community_occurrence_actions',
  ])
    assert.equal(count(db, table), 0, table);
}

test('generic share cannot leave an orphan candidate if another request takes the final receipt slot', async () => {
  const { sqlite, db, post } = fixture({ competitor: true });
  try {
    seedShares(sqlite, 9999);
    const response = await post();
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'capacity' });
    assert.equal(count(sqlite, 'community_shared_urls'), 10000);
    assert.equal(count(sqlite, 'discovery_candidates'), 0);
    assert.equal(await discovery(db, { enabled: true, policy }).claim(), null);
    assertNoPublic(sqlite);
  } finally {
    sqlite.close();
  }
});

test('a rejected receipt write rolls back new generic candidate rather than leaving a claimable row', async () => {
  const { sqlite, db, post } = fixture();
  try {
    sqlite.exec(
      "CREATE TEMP TRIGGER fail_receipt BEFORE INSERT ON community_shared_urls BEGIN SELECT RAISE(ABORT, 'synthetic receipt write failure'); END;",
    );
    assert.equal((await post()).status, 503);
    assert.equal(count(sqlite, 'community_shared_urls'), 0);
    assert.equal(count(sqlite, 'discovery_candidates'), 0);
    assert.equal(await discovery(db, { enabled: true, policy }).claim(), null);
    assertNoPublic(sqlite);
  } finally {
    sqlite.close();
  }
});

test('parallel duplicate shares have exactly one receipt and one candidate', async () => {
  const { sqlite, post } = fixture();
  try {
    const responses = await Promise.all([post(), post(url + '?utm_source=fixture')]);
    assert.deepEqual(
      responses.map((r) => r.status),
      [200, 200],
    );
    const results = await Promise.all(responses.map((r) => r.json()));
    assert.equal(results.filter((r) => r.accepted && !r.duplicate).length, 1);
    assert.equal(results.filter((r) => r.accepted && r.duplicate).length, 1);
    assert.equal(count(sqlite, 'community_shared_urls'), 1);
    assert.equal(count(sqlite, 'discovery_candidates'), 1);
    assertNoPublic(sqlite);
  } finally {
    sqlite.close();
  }
});

test('candidate capacity rejects a new URL without receipt but permits an existing candidate', async () => {
  const { sqlite, post } = fixture();
  try {
    sqlite
      .prepare(
        "WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<1000) INSERT INTO discovery_candidates(id,canonical_url,state,detected_at,updated_at,expires_at,available_at) SELECT 'seed-'||n,'https://events.example.net/seed/'||n,'DETECTED',?,?,?,? FROM nums",
      )
      .run(at, at, '2099-01-01T00:00:00.000Z', at);
    assert.equal((await post()).status, 503);
    assert.equal(count(sqlite, 'community_shared_urls'), 0);
    assert.equal(count(sqlite, 'discovery_candidates'), 1000);
    const existing = 'https://events.example.net/seed/1';
    assert.deepEqual(await (await post(existing)).json(), { accepted: true, duplicate: false });
    assert.deepEqual(await (await post(existing)).json(), { accepted: true, duplicate: true });
    assert.equal(count(sqlite, 'community_shared_urls'), 1);
    assert.equal(count(sqlite, 'discovery_candidates'), 1000);
    assertNoPublic(sqlite);
  } finally {
    sqlite.close();
  }
});
