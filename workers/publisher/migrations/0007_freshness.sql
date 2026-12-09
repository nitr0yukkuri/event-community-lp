ALTER TABLE events ADD COLUMN first_published_at TEXT;
UPDATE events SET first_published_at=coalesce((SELECT min(occurred_at) FROM event_actions WHERE event_id=events.id AND action='approve'),published_at);
CREATE TRIGGER first_publication_recorded AFTER UPDATE OF published_version ON events
WHEN NEW.published_version IS NOT NULL AND NEW.first_published_at IS NULL
BEGIN UPDATE events SET first_published_at=NEW.published_at WHERE id=NEW.id; END;
DROP VIEW public_events;
CREATE VIEW public_events AS SELECT e.slug,r.payload,r.category,r.start_at,r.deadline_at,r.support_status,e.published_at,e.published_version,e.first_published_at
FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version
JOIN publication_evidence p ON p.event_id=e.id AND p.version=e.published_version
WHERE e.published_version IS NOT NULL AND json_extract(r.payload,'$.listing_permission')='yes' AND json_extract(r.payload,'$.technical_relevance')='yes';
ALTER TABLE discovery_promotions ADD COLUMN created_at TEXT;
UPDATE discovery_promotions SET created_at=(SELECT created_at FROM event_revisions r WHERE r.event_id=discovery_promotions.event_id AND r.version=1);
CREATE INDEX discovery_promotion_expiry ON discovery_promotions(created_at);
ALTER TABLE source_checks ADD COLUMN support_result TEXT NOT NULL DEFAULT 'not_applicable';
ALTER TABLE source_checks ADD COLUMN support_hash TEXT;
CREATE INDEX event_revisions_deadline ON event_revisions(deadline_at,event_id);
CREATE INDEX event_revisions_category_start ON event_revisions(category,start_at,event_id);
