import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {identityKey} from '../shared/catalog/domain.mjs';

test('shared events match the canonical identity of the published revision',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`CREATE TABLE events (id TEXT PRIMARY KEY, slug TEXT, published_version INTEGER);
   CREATE TABLE event_revisions (event_id TEXT, version INTEGER, identity_key TEXT, start_at TEXT, payload TEXT);
   CREATE TABLE community_shared_urls (canonical_url TEXT PRIMARY KEY, first_shared_at TEXT);
   CREATE VIEW public_events AS SELECT e.slug,r.payload,r.start_at,e.published_version
    FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version;
   CREATE VIEW community_events AS SELECT p.* FROM public_events p WHERE 0;`);
  db.exec(readFileSync(new URL('../workers/publisher/migrations/0015_community_canonical_identity.sql',import.meta.url),'utf8'));
  const start_at='2090-01-20T01:00:00.000Z';
  const tracked={url:'https://events.example.net/conference?utm_source=discord&gclid=abc',start_at};
  const other={url:'https://events.example.net/other?utm_source=discord',start_at};
  db.prepare('INSERT INTO events VALUES (?,?,?)').run('id','event-id',1);
  const revision=db.prepare('INSERT INTO event_revisions VALUES (?,?,?,?,?)');
  revision.run('id',1,identityKey(tracked),start_at,JSON.stringify(tracked));
  revision.run('id',2,identityKey(other),start_at,JSON.stringify(other));
  db.prepare('INSERT INTO community_shared_urls VALUES (?,?)').run('https://events.example.net/conference','2026-12-10');
  assert.equal(db.prepare('SELECT count(*) AS n FROM community_events').get().n,1);
  db.prepare('UPDATE events SET published_version=2 WHERE id=?').run('id');
  assert.equal(db.prepare('SELECT count(*) AS n FROM community_events').get().n,0);
 }finally{db.close();}
});
