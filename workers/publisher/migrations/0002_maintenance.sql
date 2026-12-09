DROP VIEW public_events;
CREATE VIEW public_events AS
SELECT e.slug,r.payload,r.category,r.start_at,r.deadline_at,r.support_status,e.published_at,e.published_version
FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version
WHERE e.published_version IS NOT NULL;
CREATE TABLE source_checks (
 event_id TEXT NOT NULL REFERENCES events(id),
 revision INTEGER NOT NULL,
 checked_at TEXT NOT NULL,
 result TEXT NOT NULL CHECK(result IN ('match','possible_change','ambiguous','no_structured_data','unavailable','not_allowed')),
 PRIMARY KEY(event_id,revision)
);
CREATE INDEX source_checks_time ON source_checks(checked_at);
