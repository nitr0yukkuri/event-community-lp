-- D1 is authoritative. The public view selects only the approved immutable revision.
CREATE TABLE events (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  head_version INTEGER NOT NULL DEFAULT 0 CHECK(head_version >= 0),
  published_version INTEGER CHECK(published_version > 0 AND published_version <= head_version),
  state TEXT NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','REVIEW','PUBLISHED','REJECTED','UNPUBLISHED')),
  published_at TEXT,
  updated_at TEXT NOT NULL,
  last_operation_id TEXT,
  last_actor_id TEXT,
  last_action TEXT,
  CHECK((published_version IS NULL) = (published_at IS NULL)),
  CHECK(state != 'PUBLISHED' OR published_version = head_version),
  CHECK(state != 'UNPUBLISHED' OR published_version IS NULL)
);
CREATE TABLE event_revisions (
  event_id TEXT NOT NULL REFERENCES events(id),
  version INTEGER NOT NULL CHECK(version > 0),
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  identity_key TEXT NOT NULL,
  category TEXT NOT NULL CHECK(category IN ('conference','hackathon','meetup','other')),
  start_at TEXT NOT NULL,
  deadline_at TEXT,
  support_status TEXT NOT NULL CHECK(support_status IN ('yes','no','unknown')),
  created_at TEXT NOT NULL,
  operation_id TEXT NOT NULL UNIQUE,
  actor_id TEXT NOT NULL,
  PRIMARY KEY(event_id,version)
);
CREATE TABLE event_identities (
  identity_key TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id)
);
CREATE TABLE event_actions (
  operation_id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  version INTEGER NOT NULL,
  action TEXT NOT NULL,
  actor_id TEXT,
  occurred_at TEXT NOT NULL
);
CREATE INDEX event_actions_time ON event_actions(occurred_at);
CREATE INDEX event_revisions_start ON event_revisions(start_at,event_id);
CREATE INDEX events_published ON events(published_version,slug);
CREATE TRIGGER revision_guard BEFORE INSERT ON event_revisions
BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM events WHERE id=NEW.event_id AND head_version+1=NEW.version)
    THEN RAISE(ABORT,'version conflict') END;
  INSERT INTO event_identities(identity_key,event_id) VALUES(NEW.identity_key,NEW.event_id)
    ON CONFLICT(identity_key) DO NOTHING;
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM event_identities WHERE identity_key=NEW.identity_key AND event_id=NEW.event_id)
    THEN RAISE(ABORT,'identity conflict') END;
END;
CREATE TRIGGER revision_created AFTER INSERT ON event_revisions
BEGIN
  UPDATE events SET head_version=NEW.version,state='REVIEW',updated_at=NEW.created_at,
    last_operation_id=NEW.operation_id,last_actor_id=NEW.actor_id,last_action=CASE WHEN NEW.version=1 THEN 'add' ELSE 'edit' END
    WHERE id=NEW.event_id;
END;
CREATE TRIGGER action_recorded AFTER UPDATE OF last_operation_id ON events
WHEN NEW.last_operation_id IS NOT NULL AND NEW.last_operation_id IS NOT OLD.last_operation_id
BEGIN
  INSERT INTO event_actions(operation_id,event_id,version,action,actor_id,occurred_at)
  VALUES(NEW.last_operation_id,NEW.id,NEW.head_version,NEW.last_action,NEW.last_actor_id,NEW.updated_at);
END;
CREATE VIEW public_events AS
SELECT e.slug,r.payload,r.category,r.start_at,r.deadline_at,r.support_status,e.published_at
FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version
WHERE e.published_version IS NOT NULL;
