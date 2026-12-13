-- Persist a confirmation receipt and the effective review atomically.
-- Confirmation operation IDs are scoped to the confirmation action, not approval.
CREATE TABLE review_confirmation_receipts (
 operation_id TEXT PRIMARY KEY,event_id TEXT NOT NULL,version INTEGER NOT NULL,
 actor_id TEXT NOT NULL,reviewed_at TEXT NOT NULL,expires_at TEXT NOT NULL,
 evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),
 FOREIGN KEY(event_id,version) REFERENCES event_revisions(event_id,version)
);
CREATE TRIGGER review_confirmation_recorded AFTER INSERT ON review_confirmation_receipts
BEGIN
 INSERT INTO revision_reviews(event_id,version,actor_id,reviewed_at,expires_at,evidence_json)
 VALUES(NEW.event_id,NEW.version,NEW.actor_id,NEW.reviewed_at,NEW.expires_at,NEW.evidence_json)
 ON CONFLICT(event_id,version,actor_id) DO UPDATE SET reviewed_at=excluded.reviewed_at,expires_at=excluded.expires_at,evidence_json=excluded.evidence_json
 WHERE revision_reviews.reviewed_at<=excluded.reviewed_at;
END;
