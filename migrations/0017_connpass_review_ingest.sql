-- Connpass API records enter the private review queue directly; no event HTML is fetched.
CREATE TABLE discovery_provider_limits (
  provider TEXT PRIMARY KEY,
  next_at TEXT NOT NULL,
  day TEXT NOT NULL,
  requests INTEGER NOT NULL CHECK(requests > 0)
);

CREATE TRIGGER discovery_items_from_direct_review
AFTER INSERT ON discovery_candidates
WHEN NEW.state = 'REVIEW'
BEGIN
  INSERT INTO discovery_items(candidate_id, generation, item_index, item_json)
  SELECT NEW.id, NEW.version, item.key, item.value
  FROM json_each(NEW.result_json, '$.candidates') item
  WHERE item.type = 'object'
    AND typeof(item.key) = 'integer'
    AND item.key BETWEEN 0 AND 9;
END;
