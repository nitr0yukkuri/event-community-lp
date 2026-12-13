-- A trusted opt-in Discord bridge attests that an exact official URL was shared.
-- No message body, author, guild/channel identifier or message permalink is stored.
CREATE TABLE community_shared_urls (
 canonical_url TEXT PRIMARY KEY CHECK(length(canonical_url)<=1200),
 first_shared_at TEXT NOT NULL
);
CREATE VIEW community_events AS
SELECT p.* FROM public_events p
JOIN community_shared_urls s ON s.canonical_url=json_extract(p.payload,'$.url');
