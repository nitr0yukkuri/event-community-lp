import { identityKey } from './domain.mjs';

const INSERT_EVENT = 'INSERT INTO events(id,slug,updated_at) VALUES(?,?,?)';
const INSERT_REVISION =
  'INSERT INTO event_revisions(event_id,version,payload,identity_key,category,start_at,deadline_at,support_status,created_at,operation_id,actor_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)';

// Keep the catalog's persisted revision shape in one place. Discovery uses this
// helper inside its larger atomic candidate-to-review D1 batch.
export function insertEvent(db, id, slug, at) {
  return db.prepare(INSERT_EVENT).bind(id, slug, at);
}

export function insertRevision(db, id, version, event, at, ctx) {
  return db
    .prepare(INSERT_REVISION)
    .bind(
      id,
      version,
      JSON.stringify(event),
      identityKey(event),
      event.category,
      event.start_at,
      event.deadline_at,
      event.support,
      at,
      ctx.operationId,
      ctx.actorId,
    );
}
