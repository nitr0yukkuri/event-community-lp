import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { discoveryHealth } from '../shared/discovery/health.mjs';

test('discovery telemetry aggregates active states, expired remainder and age without identifiers', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(
      'CREATE TABLE discovery_candidates(state TEXT, updated_at TEXT, expires_at TEXT, canonical_url TEXT)',
    );
    const insert = sqlite.prepare('INSERT INTO discovery_candidates VALUES(?,?,?,?)');
    const at = Date.parse('2027-01-01T00:00:00.000Z');
    const iso = (offset) => new Date(at + offset).toISOString();
    const record = (state, age, until) =>
      insert.run(state, iso(-age), iso(until), 'https://example.org/private-test-value');
    record('DETECTED', 1000, 1000);
    record('PROCESSING', 1000, 1000);
    record('REVIEW', 60000, 1000);
    record('REVIEW', 5000, 1000);
    record('REVIEW', 600000, 0);
    record('FAILED', 5000, 1000);
    record('REJECTED', 5000, 1000);
    record('PROMOTED', 5000, 1000);

    let sessions = 0;
    const db = {
      withSession(policy) {
        assert.equal(policy, 'first-primary');
        sessions++;
        return {
          prepare: (sql) => ({
            bind: (...args) => ({
              all: async () => ({
                results: sqlite.prepare(sql).all(...args),
                meta: { rows_read: 8 },
              }),
            }),
          }),
        };
      },
    };
    const result = await discoveryHealth(db, at);
    assert.equal(sessions, 1);
    assert.deepEqual(result, {
      detected: 1,
      processing: 1,
      review: 2,
      failed: 1,
      rejected: 1,
      promoted: 1,
      expired: 0,
      expired_remaining: 1,
      oldest_review_updated_age_seconds: 60,
      rows_read: 8,
    });
    assert.ok(!JSON.stringify(result).includes('private-test-value'));
  } finally {
    sqlite.close();
  }
});

test('empty queue and missing D1 measurement remain explicitly unknown', async () => {
  const db = {
    prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }) }),
  };
  const result = await discoveryHealth(db);
  assert.equal(result.review, 0);
  assert.equal(result.oldest_review_updated_age_seconds, null);
  assert.equal(result.rows_read, null);
});
