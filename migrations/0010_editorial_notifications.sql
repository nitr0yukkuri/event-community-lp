CREATE TABLE editorial_notification_runs (
 slot TEXT PRIMARY KEY,claimed_at TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('claimed','sent','failed'))
);
