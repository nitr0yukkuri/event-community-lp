-- Keep Connpass review outcomes after the short-lived candidate row is purged.
CREATE TABLE connpass_import_state (
  event_id TEXT PRIMARY KEY
    CHECK(length(event_id) BETWEEN 1 AND 16 AND event_id NOT GLOB '*[^0-9]*'),
  canonical_url TEXT CHECK(canonical_url IS NULL OR length(canonical_url)<=1200),
  state TEXT NOT NULL CHECK(state IN ('REVIEW','REJECTED','PROMOTED','RETRY')),
  updated_at TEXT NOT NULL,
  retry_at TEXT,
  CHECK((state='RETRY')=(canonical_url IS NULL)),
  CHECK((state='RETRY')=(retry_at IS NOT NULL))
);

CREATE INDEX community_shared_urls_recent
  ON community_shared_urls(first_shared_at DESC,canonical_url);

-- Previously promoted Connpass records remain handled after their candidate expires.
WITH event_urls AS (
  SELECT json_extract(payload,'$.url') AS canonical_url,created_at
  FROM event_revisions
),
parsed AS (
  SELECT
    canonical_url,
    rtrim(substr(canonical_url,instr(canonical_url,'/event/')+7),'/') AS event_id,
    max(created_at) AS updated_at
  FROM event_urls
  WHERE instr(canonical_url,'/event/')>0
    AND (canonical_url LIKE 'https://connpass.com/event/%'
      OR canonical_url LIKE 'https://%.connpass.com/event/%')
  GROUP BY canonical_url,event_id
)
INSERT OR IGNORE INTO connpass_import_state(event_id,canonical_url,state,updated_at)
SELECT event_id,canonical_url,'PROMOTED',updated_at
FROM parsed
WHERE length(event_id) BETWEEN 1 AND 16
  AND event_id NOT GLOB '*[^0-9]*';

-- Preserve current reviews and terminal candidates during rollout.
INSERT OR IGNORE INTO connpass_import_state(event_id,canonical_url,state,updated_at)
SELECT
  rtrim(substr(canonical_url,instr(canonical_url,'/event/')+7),'/'),
  canonical_url,
  state,
  updated_at
FROM discovery_candidates
WHERE state IN ('REVIEW','REJECTED','PROMOTED')
  AND instr(canonical_url,'/event/')>0
  AND (canonical_url LIKE 'https://connpass.com/event/%'
    OR canonical_url LIKE 'https://%.connpass.com/event/%')
  AND length(rtrim(substr(canonical_url,instr(canonical_url,'/event/')+7),'/')) BETWEEN 1 AND 16
  AND rtrim(substr(canonical_url,instr(canonical_url,'/event/')+7),'/') NOT GLOB '*[^0-9]*';

CREATE TRIGGER connpass_import_state_after_candidate_insert
AFTER INSERT ON discovery_candidates
WHEN NEW.state='REVIEW'
  AND instr(NEW.canonical_url,'/event/')>0
  AND (NEW.canonical_url LIKE 'https://connpass.com/event/%'
    OR NEW.canonical_url LIKE 'https://%.connpass.com/event/%')
  AND length(rtrim(substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7),'/')) BETWEEN 1 AND 16
  AND rtrim(substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7),'/') NOT GLOB '*[^0-9]*'
BEGIN
  INSERT INTO connpass_import_state(event_id,canonical_url,state,updated_at,retry_at)
  VALUES(
    rtrim(substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7),'/'),
    NEW.canonical_url,'REVIEW',NEW.updated_at,NULL
  )
  ON CONFLICT(event_id) DO UPDATE SET
    canonical_url=excluded.canonical_url,
    state='REVIEW',
    updated_at=excluded.updated_at,
    retry_at=NULL
  WHERE connpass_import_state.state='RETRY';
END;

-- Generic discovery can finish a Connpass candidate that was already queued.
CREATE TRIGGER connpass_import_state_after_candidate_review
AFTER UPDATE OF state ON discovery_candidates
WHEN NEW.state='REVIEW'
  AND OLD.state<>'REVIEW'
  AND instr(NEW.canonical_url,'/event/')>0
  AND (NEW.canonical_url LIKE 'https://connpass.com/event/%'
    OR NEW.canonical_url LIKE 'https://%.connpass.com/event/%')
  AND length(rtrim(substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7),'/')) BETWEEN 1 AND 16
  AND rtrim(substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7),'/') NOT GLOB '*[^0-9]*'
BEGIN
  INSERT INTO connpass_import_state(event_id,canonical_url,state,updated_at,retry_at)
  VALUES(
    rtrim(substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7),'/'),
    NEW.canonical_url,'REVIEW',NEW.updated_at,NULL
  )
  ON CONFLICT(event_id) DO UPDATE SET
    canonical_url=excluded.canonical_url,
    state='REVIEW',
    updated_at=excluded.updated_at,
    retry_at=NULL
  WHERE connpass_import_state.state='RETRY';
END;

CREATE TRIGGER connpass_import_state_after_terminal_review
AFTER UPDATE OF state ON discovery_candidates
WHEN NEW.state IN ('REJECTED','PROMOTED')
  AND instr(NEW.canonical_url,'/event/')>0
  AND (NEW.canonical_url LIKE 'https://connpass.com/event/%'
    OR NEW.canonical_url LIKE 'https://%.connpass.com/event/%')
  AND length(rtrim(substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7),'/')) BETWEEN 1 AND 16
  AND rtrim(substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7),'/') NOT GLOB '*[^0-9]*'
BEGIN
  INSERT INTO connpass_import_state(event_id,canonical_url,state,updated_at,retry_at)
  VALUES(
    rtrim(substr(NEW.canonical_url,instr(NEW.canonical_url,'/event/')+7),'/'),
    NEW.canonical_url,NEW.state,NEW.updated_at,NULL
  )
  ON CONFLICT(event_id) DO UPDATE SET
    canonical_url=excluded.canonical_url,
    state=CASE WHEN connpass_import_state.state='PROMOTED'
      THEN 'PROMOTED' ELSE excluded.state END,
    updated_at=excluded.updated_at,
    retry_at=NULL;
END;

-- An undecided review that expires can be fetched again; terminal outcomes persist.
CREATE TRIGGER connpass_import_state_after_pending_candidate_delete
AFTER DELETE ON discovery_candidates
WHEN OLD.state='REVIEW'
  AND instr(OLD.canonical_url,'/event/')>0
  AND (OLD.canonical_url LIKE 'https://connpass.com/event/%'
    OR OLD.canonical_url LIKE 'https://%.connpass.com/event/%')
BEGIN
  DELETE FROM connpass_import_state
  WHERE event_id=rtrim(substr(OLD.canonical_url,instr(OLD.canonical_url,'/event/')+7),'/')
    AND canonical_url=OLD.canonical_url
    AND state='REVIEW';
END;
