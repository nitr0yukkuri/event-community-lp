-- Internal staging only. No candidate field is part of public_events.
CREATE TABLE discovery_candidates (
 id TEXT PRIMARY KEY,
 canonical_url TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL CHECK(state IN ('DETECTED','PROCESSING','REVIEW','FAILED','REJECTED','EXPIRED','PROMOTED')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 detected_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
 available_at TEXT NOT NULL,
 lease_id TEXT,
 lease_until TEXT,
 result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
 error_code TEXT,
 promoted_event_id TEXT REFERENCES events(id),
 CHECK((state='PROMOTED')=(promoted_event_id IS NOT NULL)),
 CHECK((state='PROCESSING')=(lease_id IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE INDEX discovery_ready ON discovery_candidates(state,available_at,detected_at);
CREATE INDEX discovery_expiry ON discovery_candidates(expires_at);
