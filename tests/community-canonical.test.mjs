import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { identityKey } from '../shared/catalog/domain.mjs';

test('shared events match the canonical identity of the published revision', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE events (id TEXT PRIMARY KEY, slug TEXT, published_version INTEGER);
   CREATE TABLE event_revisions (event_id TEXT, version INTEGER, identity_key TEXT, start_at TEXT, payload TEXT);
   CREATE TABLE community_shared_urls (canonical_url TEXT PRIMARY KEY, first_shared_at TEXT);
   CREATE VIEW public_events AS SELECT e.slug,r.payload,r.start_at,e.published_version
    FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version;
   CREATE VIEW community_events AS SELECT p.* FROM public_events p WHERE 0;`);
    db.exec(
      readFileSync(
        new URL('../migrations/0015_community_canonical_identity.sql', import.meta.url),
        'utf8',
      ),
    );
    const start_at = '2090-01-20T01:00:00.000Z';
    const tracked = {
      url: 'https://events.example.net/conference?utm_source=discord&gclid=abc',
      start_at,
    };
    const other = { url: 'https://events.example.net/other?utm_source=discord', start_at };
    db.prepare('INSERT INTO events VALUES (?,?,?)').run('id', 'event-id', 1);
    const revision = db.prepare('INSERT INTO event_revisions VALUES (?,?,?,?,?)');
    revision.run('id', 1, identityKey(tracked), start_at, JSON.stringify(tracked));
    revision.run('id', 2, identityKey(other), start_at, JSON.stringify(other));
    db.prepare('INSERT INTO community_shared_urls VALUES (?,?)').run(
      'https://events.example.net/conference',
      '2026-12-10',
    );
    assert.equal(db.prepare('SELECT count(*) AS n FROM community_events').get().n, 1);
    db.prepare('UPDATE events SET published_version=2 WHERE id=?').run('id');
    assert.equal(db.prepare('SELECT count(*) AS n FROM community_events').get().n, 0);
  } finally {
    db.close();
  }
});

test('indexed view preserves exact shared identity', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE events (id TEXT PRIMARY KEY, slug TEXT, published_version INTEGER);
   CREATE TABLE event_revisions (event_id TEXT, version INTEGER, identity_key TEXT, start_at TEXT, payload TEXT);
   CREATE TABLE community_shared_urls (canonical_url TEXT PRIMARY KEY, first_shared_at TEXT);
   CREATE VIEW public_events AS SELECT e.slug,r.payload,r.start_at,e.published_version
    FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version;
   CREATE VIEW community_events AS SELECT p.* FROM public_events p WHERE 0;`);
    db.exec(
      readFileSync(
        new URL('../migrations/0015_community_canonical_identity.sql', import.meta.url),
        'utf8',
      ),
    );
    const start = '2090-01-20T01:00:00.000Z';
    const urls = [
      'https://events.example.net/a',
      'https://events.example.net/ab',
      'https://events.example.net/日本',
    ];
    const e = db.prepare('INSERT INTO events VALUES (?,?,?)'),
      r = db.prepare('INSERT INTO event_revisions VALUES (?,?,?,?,?)'),
      share = db.prepare('INSERT INTO community_shared_urls VALUES (?,?)');
    for (const [i, url] of urls.entries()) {
      const id = String(i);
      e.run(id, 'event-' + id, 1);
      r.run(id, 1, url + '\n' + start, start, '{}');
      share.run(url, '2026-12-10');
    }
    e.run('bad', 'event-bad', 1);
    r.run('bad', 1, urls[0] + '\n' + '2091-01-01T00:00:00.000Z', start, '{}');
    const before = db.prepare('SELECT slug FROM community_events ORDER BY slug').all();
    db.exec(
      readFileSync(
        new URL('../migrations/0016_community_shared_url_lookup.sql', import.meta.url),
        'utf8',
      ),
    );
    assert.deepEqual(db.prepare('SELECT slug FROM community_events ORDER BY slug').all(), before);
    assert.deepEqual(
      before.map((x) => x.slug),
      ['event-0', 'event-1', 'event-2'],
    );
    db.prepare('DELETE FROM community_shared_urls WHERE canonical_url=?').run(urls[0]);
    assert.deepEqual(
      db
        .prepare('SELECT slug FROM community_events ORDER BY slug')
        .all()
        .map((x) => x.slug),
      ['event-1', 'event-2'],
    );
  } finally {
    db.close();
  }
});
