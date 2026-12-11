-- Match the immutable published revision's canonical identity, including its
-- start time, so tracking parameters do not hide a shared event.
DROP VIEW community_events;
CREATE VIEW community_events AS
SELECT p.* FROM public_events p
JOIN events e ON e.slug = p.slug
JOIN event_revisions r ON r.event_id = e.id AND r.version = p.published_version
JOIN community_shared_urls s ON r.identity_key = s.canonical_url || char(10) || r.start_at;
