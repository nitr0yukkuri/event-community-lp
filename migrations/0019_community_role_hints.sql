-- Private advisory evidence only. No Discord role IDs, member/publisher IDs,
-- message contents, or public event facts are stored here.
CREATE TABLE community_role_hints (
  canonical_url TEXT NOT NULL REFERENCES community_shared_urls(canonical_url) ON DELETE CASCADE,
  hint TEXT NOT NULL CHECK(hint IN (
    'category:conference','category:hackathon','category:meetup','support:yes',
    'topic:frontend','topic:backend','topic:infrastructure','topic:mobile','topic:security',
    'region:kansai','region:kanto','region:tokai','region:kyushu','region:hokkaido',
    'region:tohoku','region:hokuriku_koshinetsu','region:chugoku_shikoku','region:overseas',
    'format:online'
  )),
  observed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK(expires_at>observed_at),
  PRIMARY KEY(canonical_url,hint)
);
CREATE INDEX community_role_hints_expiry ON community_role_hints(expires_at);
CREATE TRIGGER community_role_hints_drop_after_review
AFTER UPDATE OF state ON discovery_candidates
WHEN NEW.state IN ('PROMOTED','REJECTED')
BEGIN
  DELETE FROM community_role_hints WHERE canonical_url=NEW.canonical_url;
END;
-- A previously queued but unreviewed Connpass URL may be completed by the
-- approved API adapter, never by the prohibited generic HTML fetcher.
CREATE TRIGGER discovery_items_from_pending_api_review
AFTER UPDATE OF state ON discovery_candidates
WHEN NEW.state='REVIEW' AND OLD.state IN ('DETECTED','FAILED')
  AND NEW.version=OLD.version+1 AND NEW.result_json IS NOT NULL
BEGIN
  INSERT INTO discovery_items(candidate_id,generation,item_index,item_json)
  SELECT NEW.id,NEW.version,j.key,j.value FROM json_each(NEW.result_json,'$.candidates') j
  WHERE j.type='object' AND typeof(j.key)='integer' AND j.key BETWEEN 0 AND 9;
END;
