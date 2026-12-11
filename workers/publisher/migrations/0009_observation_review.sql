-- Carry observations only for the same stable program ID and source URL.
-- Human review of unrelated fields must not erase pending upstream changes.
CREATE TRIGGER scholarship_observations_carried AFTER UPDATE OF published_version ON events
WHEN NEW.published_version IS NOT NULL AND OLD.published_version IS NOT NULL AND NEW.published_version<>OLD.published_version
BEGIN
 INSERT INTO scholarship_source_checks(event_id,revision,program_id,checked_at,source_url,result,content_hash,pending_change)
 SELECT c.event_id,NEW.published_version,c.program_id,c.checked_at,c.source_url,c.result,c.content_hash,c.pending_change
 FROM scholarship_source_checks c JOIN event_revisions r ON r.event_id=NEW.id AND r.version=NEW.published_version
 JOIN json_each(r.payload,'$.scholarship_programs') p ON json_extract(p.value,'$.id')=c.program_id AND json_extract(p.value,'$.url')=c.source_url
 WHERE c.event_id=NEW.id AND c.revision=OLD.published_version
 ON CONFLICT(event_id,revision,program_id) DO NOTHING;
END;
CREATE TABLE scholarship_observation_resolutions (
 operation_id TEXT PRIMARY KEY,event_id TEXT NOT NULL,revision INTEGER NOT NULL,program_id TEXT NOT NULL,
 observed_at TEXT NOT NULL,content_hash TEXT NOT NULL,source_url TEXT NOT NULL,verified_at TEXT NOT NULL,
 actor_id TEXT NOT NULL,resolved_at TEXT NOT NULL,
 FOREIGN KEY(event_id,revision,program_id) REFERENCES scholarship_source_checks(event_id,revision,program_id)
);
CREATE TRIGGER scholarship_resolution_guard BEFORE INSERT ON scholarship_observation_resolutions
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM scholarship_source_checks c JOIN events e ON e.id=c.event_id
 WHERE c.event_id=NEW.event_id AND c.revision=NEW.revision AND e.published_version=c.revision AND c.program_id=NEW.program_id
 AND c.pending_change=1 AND c.checked_at=NEW.observed_at AND c.content_hash=NEW.content_hash AND c.source_url=NEW.source_url
 AND c.result IN ('possible_change','unchanged_candidate')) THEN RAISE(ABORT,'observation conflict') END;
END;
CREATE TRIGGER scholarship_resolution_recorded AFTER INSERT ON scholarship_observation_resolutions
BEGIN
 UPDATE scholarship_source_checks SET pending_change=0 WHERE event_id=NEW.event_id AND revision=NEW.revision AND program_id=NEW.program_id;
END;
CREATE INDEX scholarship_observation_pending ON scholarship_source_checks(pending_change,checked_at);
