-- Copie locale de ma Media Library.
CREATE TABLE media_folders (
  janitor_id TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  parent_id  TEXT,
  files      TEXT NOT NULL DEFAULT '[]',  -- JSON : [{url, name}]
  fetched_at TEXT NOT NULL
);
