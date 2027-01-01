-- URL sharing is only acquisition evidence. An editorial grant binds one
-- independently approved occurrence revision and its publication epoch.
-- No legacy URL is promoted into an occurrence grant.
CREATE TABLE community_occurrence_actions (
 sequence INTEGER PRIMARY KEY AUTOINCREMENT,
 operation_id TEXT NOT NULL UNIQUE,
 event_id TEXT NOT NULL REFERENCES events(id),
 version INTEGER NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('grant','regrant','revoke')),
 canonical_url TEXT,
 published_at TEXT,
 prior_sequence INTEGER,
 actor_id TEXT NOT NULL,
 occurred_at TEXT NOT NULL,
 FOREIGN KEY(event_id,version) REFERENCES event_revisions(event_id,version),
 CHECK((action='revoke' AND canonical_url IS NULL AND published_at IS NULL AND prior_sequence IS NULL)
 OR (action IN ('grant','regrant') AND canonical_url IS NOT NULL AND published_at IS NOT NULL AND prior_sequence>=0 AND prior_sequence IS NOT NULL))
);
CREATE INDEX community_occurrence_latest ON community_occurrence_actions(event_id,sequence DESC);
CREATE TRIGGER community_occurrence_grant_guard BEFORE INSERT ON community_occurrence_actions
WHEN NEW.action IN ('grant','regrant')
BEGIN
 SELECT CASE WHEN NOT EXISTS (
  SELECT 1 FROM public_events p JOIN events e ON e.slug=p.slug
  JOIN event_revisions r ON r.event_id=e.id AND r.version=p.published_version
  JOIN community_shared_urls s ON s.canonical_url=NEW.canonical_url AND r.identity_key=s.canonical_url||char(10)||r.start_at
  WHERE e.id=NEW.event_id AND e.head_version=p.published_version AND p.published_version=NEW.version
    AND p.published_at=NEW.published_at AND s.canonical_url=NEW.canonical_url
 ) THEN RAISE(ABORT,'occurrence grant requires approved shared revision') END;
 SELECT CASE WHEN NEW.prior_sequence<>coalesce((SELECT max(sequence) FROM community_occurrence_actions WHERE event_id=NEW.event_id),0)
 THEN RAISE(ABORT,'occurrence grant conflict') END;
 SELECT CASE WHEN (NEW.action='regrant')<>coalesce((SELECT action='revoke' FROM community_occurrence_actions WHERE event_id=NEW.event_id ORDER BY sequence DESC LIMIT 1),0)
 THEN RAISE(ABORT,'occurrence regrant required') END;
END;
CREATE TRIGGER community_occurrence_immutable_update BEFORE UPDATE ON community_occurrence_actions
BEGIN SELECT RAISE(ABORT,'immutable occurrence action'); END;
CREATE TRIGGER community_occurrence_immutable_delete BEFORE DELETE ON community_occurrence_actions
BEGIN SELECT RAISE(ABORT,'immutable occurrence action'); END;
DROP VIEW community_events;
CREATE VIEW community_events AS
SELECT p.* FROM public_events p
JOIN events e ON e.slug=p.slug
JOIN event_revisions r ON r.event_id=e.id AND r.version=p.published_version
JOIN community_occurrence_actions g ON g.sequence=(SELECT max(sequence) FROM community_occurrence_actions WHERE event_id=e.id)
JOIN community_shared_urls s ON s.canonical_url=g.canonical_url
WHERE g.action IN ('grant','regrant') AND g.version=p.published_version
 AND g.published_at=p.published_at AND r.identity_key=s.canonical_url||char(10)||r.start_at;
