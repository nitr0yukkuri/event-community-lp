ALTER TABLE revision_reviews ADD COLUMN evidence_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(evidence_json));
CREATE TABLE publication_evidence (
 event_id TEXT NOT NULL,version INTEGER NOT NULL,reviewed_at TEXT NOT NULL,evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),
 PRIMARY KEY(event_id,version),FOREIGN KEY(event_id,version) REFERENCES event_revisions(event_id,version)
);
DROP TRIGGER publication_review_guard;
CREATE TRIGGER publication_review_guard BEFORE UPDATE OF published_version ON events
WHEN NEW.published_version IS NOT NULL AND (NEW.published_version IS NOT OLD.published_version OR NEW.last_action='approve')
BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM event_revisions r JOIN revision_reviews v ON v.event_id=r.event_id AND v.version=r.version
  WHERE r.event_id=NEW.id AND r.version=NEW.published_version
    AND json_extract(r.payload,'$.listing_permission')='yes' AND json_extract(r.payload,'$.technical_relevance')='yes'
    AND json_extract(r.payload,'$.source_checked_at') IS NOT NULL
    AND v.actor_id=NEW.last_actor_id AND v.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')
    AND EXISTS(SELECT 1 FROM json_each(v.evidence_json))
 ) THEN RAISE(ABORT,'publication review required') END;
END;
CREATE TRIGGER publication_evidence_recorded AFTER UPDATE OF published_version ON events
WHEN NEW.published_version IS NOT NULL AND NEW.last_action='approve'
BEGIN
 INSERT INTO publication_evidence(event_id,version,reviewed_at,evidence_json)
 SELECT NEW.id,NEW.published_version,reviewed_at,evidence_json FROM revision_reviews
 WHERE event_id=NEW.id AND version=NEW.published_version AND actor_id=NEW.last_actor_id
 ON CONFLICT(event_id,version) DO UPDATE SET reviewed_at=excluded.reviewed_at,evidence_json=excluded.evidence_json;
END;
CREATE TRIGGER revision_content_immutable BEFORE UPDATE OF event_id,version,payload,identity_key,category,start_at,deadline_at,support_status,created_at,operation_id ON event_revisions
BEGIN SELECT RAISE(ABORT,'immutable revision'); END;
CREATE TRIGGER discovery_cleanup_old_items AFTER UPDATE OF state ON discovery_candidates
WHEN NEW.state='DETECTED' AND OLD.state IN ('PROMOTED','REJECTED','FAILED')
BEGIN DELETE FROM discovery_items WHERE candidate_id=NEW.id; END;
DROP VIEW public_events;
CREATE VIEW public_events AS SELECT e.slug,r.payload,r.category,r.start_at,r.deadline_at,r.support_status,e.published_at,e.published_version
FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version
JOIN publication_evidence p ON p.event_id=e.id AND p.version=e.published_version
WHERE e.published_version IS NOT NULL AND json_extract(r.payload,'$.listing_permission')='yes' AND json_extract(r.payload,'$.technical_relevance')='yes';
