-- Keep automated observations separate from editorial verification and published facts.
CREATE TABLE scholarship_source_checks (
 event_id TEXT NOT NULL,revision INTEGER NOT NULL,program_id TEXT NOT NULL,
 checked_at TEXT NOT NULL,source_url TEXT NOT NULL,
 result TEXT NOT NULL CHECK(result IN ('baseline','unchanged_candidate','possible_change','unavailable','not_allowed')),
 content_hash TEXT,
 pending_change INTEGER NOT NULL DEFAULT 0 CHECK(pending_change IN (0,1)),
 PRIMARY KEY(event_id,revision,program_id),
 FOREIGN KEY(event_id,revision) REFERENCES event_revisions(event_id,version)
);
CREATE INDEX scholarship_source_checks_due ON scholarship_source_checks(checked_at);
CREATE INDEX event_actions_revision ON event_actions(event_id,action,version);
