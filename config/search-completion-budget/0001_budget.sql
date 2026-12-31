-- Apply only to a dedicated completion-budget database, never the canonical events DB.
CREATE TABLE IF NOT EXISTS search_completion_budget(
  day TEXT PRIMARY KEY NOT NULL,
  calls INTEGER NOT NULL CHECK(calls BETWEEN 1 AND 25)
);
