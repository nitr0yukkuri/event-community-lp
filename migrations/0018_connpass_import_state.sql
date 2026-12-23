-- Keep Connpass review outcomes after the short-lived candidate row is purged.
CREATE TABLE connpass_import_state (
  event_id TEXT PRIMARY KEY
    CHECK(length(event_id) BETWEEN 1 AND 16 AND event_id NOT GLOB '*[^0-9]*'),
  canonical_url TEXT NOT NULL CHECK(length(canonical_url)<=1200),
  state TEXT NOT NULL CHECK(state IN ('REVIEW','REJECTED','PROMOTED')),
  updated_at TEXT NOT NULL
);

CREATE INDEX community_shared_urls_recent
  ON community_shared_urls(first_shared_at DESC,canonical_url);

-- A previously promoted Connpass record remains handled even if its review
-- candidate expired before this migration was applied.
WITH event_urls AS (
  SELECT json_extract(payload,'$.url') AS canonical_url,created_at
  FROM event_revisions
),
parsed AS (
  SELECT
    canonical_url,
    substr(
      canonical_url,
      instr(canonical_url,'/event/')+7,
      length(rtrim(canonical_url,'/'))-instr(canonical_url,'/event/')-6
    ) AS event_id,
    max(created_at) AS updated_at
  FROM event_urls
  WHERE canonical_url LIKE 'https://connpass.com/event/%'
     OR canonical_url LIKE 'https://%.connpass.com/event/%'
  GROUP BY canonical_url,event_id
)
INSERT OR IGNORE INTO connpass_import_state(event_id,canonical_url,state,updated_at)
SELECT event_id,canonical_url,'PROMOTED',updated_at
FROM parsed
WHERE length(event_id) BETWEEN 1 AND 16
  AND event_id NOT GLOB '*[^0-9]*';

-- Preserve active and terminal discovery candidates during rollout. A
-- promoted event identity inserted above takes precedence over a stale review.
INSERT OR IGNORE INTO connpass_import_state(event_id,canonical_url,state,updated_at)
SELECT
  substr(canonical_url,instr(canonical_url,'/event/')+7,
    length(rtrim(canonical_url,'/'))-instr(canonical_url,'/event/')-6),
  canonical_url,
  state,
  updated_at
FROM discovery_candidates
WHERE state IN ('REVIEW','REJECTED','PROMOTED')
  AND (canonical_url LIKE 'https://connpass.com/event/%'
    OR canonical_url LIKE 'https://%.connpass.com/event/%')
  AND instr(canonical_url,'/event/')>0
  AND length(substr(canonical_url,instr(canonical_url,'/event/')+7,
    length(rtrim(canonical_url,'/'))-instr(canonical_url,'/event/')-6)) BETWEEN 1 AND 16
  AND substr(canonical_url,instr(canonical_url,'/event/')+7,
    length(rtrim(canonical_url,'/'))-instr(canonical_url,'/event/')-6) NOT GLOB '*[^0-9]*';

CREATE TRIGGER connpass_import_state_after_candidate_insert
AFTER INSERT ON discovery_candidates
WHEN NEW.state='REVIEW'
  AND (NEW.canonical_url LIKE 'https://connpass.com/event/%'
    OR NEW.canonical_url LIKE 'https://%.connpass.com/event/%')
  AND instr(NEW.canonical_url,'/event/')>0
  AND length(substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7,
    length(rtrim(NEW.canonical_url,'/'))-instr(NEW.canonical_url,'/event/')-6)) BETWEEN 1 AND 16
  AND substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7,
    length(rtrim(NEW.canonical_url,'/'))-instr(NEW.canonical_url,'/event/')-6) NOT GLOB '*[^0-9]*'
BEGIN
  INSERT OR IGNORE INTO connpass_import_state(event_id,canonical_url,state,updated_at)
  VALUES(
    substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7,
      length(rtrim(NEW.canonical_url,'/'))-instr(NEW.canonical_url,'/event/')-6),
    NEW.canonical_url,'REVIEW',NEW.updated_at
  );
END;

CREATE TRIGGER connpass_import_state_after_terminal_review
AFTER UPDATE OF state ON discovery_candidates
WHEN NEW.state IN ('REJECTED','PROMOTED')
  AND (NEW.canonical_url LIKE 'https://connpass.com/event/%'
    OR NEW.canonical_url LIKE 'https://%.connpass.com/event/%')
  AND instr(NEW.canonical_url,'/event/')>0
  AND length(substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7,
    length(rtrim(NEW.canonical_url,'/'))-instr(NEW.canonical_url,'/event/')-6)) BETWEEN 1 AND 16
  AND substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7,
    length(rtrim(NEW.canonical_url,'/'))-instr(NEW.canonical_url,'/event/')-6) NOT GLOB '*[^0-9]*'
BEGIN
  INSERT INTO connpass_import_state(event_id,canonical_url,state,updated_at)
  VALUES(
    substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7,
      length(rtrim(NEW.canonical_url,'/'))-instr(NEW.canonical_url,'/event/')-6),
    NEW.canonical_url,NEW.state,NEW.updated_at
  )
  ON CONFLICT(event_id) DO UPDATE SET
    canonical_url=excluded.canonical_url,
    state=CASE WHEN connpass_import_state.state='PROMOTED'
      THEN 'PROMOTED' ELSE excluded.state END,
    updated_at=excluded.updated_at;
END;

-- An undecided review that expires can be fetched again. Terminal outcomes
-- above survive candidate deletion and suppress automatic re-import.
CREATE TRIGGER connpass_import_state_after_pending_candidate_delete
AFTER DELETE ON discovery_candidates
WHEN OLD.state='REVIEW'
  AND (OLD.canonical_url LIKE 'https://connpass.com/event/%'
    OR OLD.canonical_url LIKE 'https://%.connpass.com/event/%')
  AND instr(OLD.canonical_url,'/event/')>0
BEGIN
  DELETE FROM connpass_import_state
  WHERE event_id=substr(OLD.canonical_url,instr(OLD.canonical_url,'/event/')+7,
      length(rtrim(OLD.canonical_url,'/'))-instr(OLD.canonical_url,'/event/')-6)
    AND canonical_url=OLD.canonical_url
    AND state='REVIEW';
END;
