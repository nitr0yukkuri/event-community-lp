-- Source pages may contain more than one event. The parent tracks the retrieval job.
ALTER TABLE discovery_promotions ADD COLUMN item_index INTEGER NOT NULL DEFAULT 0;
CREATE TABLE discovery_items (
 candidate_id TEXT NOT NULL REFERENCES discovery_candidates(id) ON DELETE CASCADE,
 generation INTEGER NOT NULL, item_index INTEGER NOT NULL CHECK(item_index>=0 AND item_index<10),
 item_json TEXT NOT NULL CHECK(json_valid(item_json)),
 state TEXT NOT NULL DEFAULT 'REVIEW' CHECK(state IN ('REVIEW','PROMOTED','REJECTED')),
 event_id TEXT REFERENCES events(id),
 CHECK((state='PROMOTED')=(event_id IS NOT NULL)),
 PRIMARY KEY(candidate_id,generation,item_index)
);
INSERT INTO discovery_items(candidate_id,generation,item_index,item_json)
SELECT c.id,c.version,j.key,j.value FROM discovery_candidates c,json_each(c.result_json,'$.candidates') j
WHERE c.state='REVIEW' AND j.type='object' AND typeof(j.key)='integer' AND j.key BETWEEN 0 AND 9;
CREATE TRIGGER discovery_items_created AFTER UPDATE OF state ON discovery_candidates
WHEN NEW.state='REVIEW' AND OLD.state='PROCESSING'
BEGIN
 INSERT INTO discovery_items(candidate_id,generation,item_index,item_json)
 SELECT NEW.id,NEW.version,j.key,j.value FROM json_each(NEW.result_json,'$.candidates') j
 WHERE j.type='object' AND typeof(j.key)='integer' AND j.key BETWEEN 0 AND 9;
END;
CREATE TABLE discovery_host_limits (
 origin TEXT PRIMARY KEY,next_at TEXT NOT NULL,day TEXT NOT NULL,requests INTEGER NOT NULL CHECK(requests>0)
);
