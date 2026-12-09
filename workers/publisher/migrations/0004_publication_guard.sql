-- Enforce publication separately from event attendance eligibility.
CREATE TABLE revision_reviews (
 event_id TEXT NOT NULL, version INTEGER NOT NULL, actor_id TEXT NOT NULL,
 reviewed_at TEXT NOT NULL, expires_at TEXT NOT NULL,
 PRIMARY KEY(event_id,version,actor_id),
 FOREIGN KEY(event_id,version) REFERENCES event_revisions(event_id,version)
);
CREATE TABLE revision_evidence (
 event_id TEXT NOT NULL, version INTEGER NOT NULL, source_url TEXT NOT NULL,
 checked_at TEXT NOT NULL, method TEXT NOT NULL, extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
 PRIMARY KEY(event_id,version),
 FOREIGN KEY(event_id,version) REFERENCES event_revisions(event_id,version)
);
CREATE TABLE discovery_promotions (
 operation_id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL, candidate_version INTEGER NOT NULL,
 actor_id TEXT NOT NULL, input_hash TEXT NOT NULL, event_id TEXT NOT NULL REFERENCES events(id)
);
CREATE TRIGGER publication_review_guard BEFORE UPDATE OF published_version ON events
WHEN NEW.published_version IS NOT NULL AND (NEW.published_version IS NOT OLD.published_version OR NEW.last_action='approve')
BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM event_revisions r JOIN revision_reviews v ON v.event_id=r.event_id AND v.version=r.version
  WHERE r.event_id=NEW.id AND r.version=NEW.published_version
    AND json_extract(r.payload,'$.listing_permission')='yes'
    AND json_extract(r.payload,'$.source_checked_at') IS NOT NULL
    AND v.actor_id=NEW.last_actor_id AND v.expires_at>NEW.updated_at
 ) THEN RAISE(ABORT,'publication review required') END;
END;
DROP VIEW public_events;
CREATE VIEW public_events AS SELECT e.slug,r.payload,r.category,r.start_at,r.deadline_at,r.support_status,e.published_at,e.published_version
FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version
WHERE e.published_version IS NOT NULL AND json_extract(r.payload,'$.listing_permission')='yes';
