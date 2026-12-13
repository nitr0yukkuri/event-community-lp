-- Preserve the applied migration chain for local/staging databases.
-- Editorial work is handled by the private review queues, not push delivery.
DROP TABLE IF EXISTS editorial_notification_runs;
