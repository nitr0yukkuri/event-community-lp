-- Preserve the published revision identity equality while making the shared URL
-- an indexed lookup instead of scanning every shared URL for every event.
DROP VIEW community_events;
CREATE VIEW community_events AS
SELECT p.* FROM public_events p
JOIN events e ON e.slug = p.slug
JOIN event_revisions r ON r.event_id = e.id AND r.version = p.published_version
JOIN community_shared_urls s
 ON s.canonical_url = substr(r.identity_key, 1, length(r.identity_key) - length(r.start_at) - 1)
 AND r.identity_key = s.canonical_url || char(10) || r.start_at;
