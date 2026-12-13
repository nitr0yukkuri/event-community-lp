-- Sticky event/aggregate source flags are observations, not published facts.
ALTER TABLE source_checks ADD COLUMN pending_event_change INTEGER NOT NULL DEFAULT 0 CHECK(pending_event_change IN (0,1));
ALTER TABLE source_checks ADD COLUMN pending_support_change INTEGER NOT NULL DEFAULT 0 CHECK(pending_support_change IN (0,1));
UPDATE source_checks SET pending_event_change=CASE WHEN result IN ('possible_change','ambiguous') THEN 1 ELSE 0 END,pending_support_change=CASE WHEN support_result='possible_change' THEN 1 ELSE 0 END;
