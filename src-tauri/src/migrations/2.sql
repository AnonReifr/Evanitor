-- Analyse automatique : à quelle étape chaque requête a été vue.
ALTER TABLE discovery ADD COLUMN context TEXT NOT NULL DEFAULT '';

CREATE TABLE lorebooks (
  janitor_id TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  entries    INTEGER,
  characters TEXT NOT NULL DEFAULT '[]',  -- JSON : bots liés
  updated_at TEXT,
  fetched_at TEXT NOT NULL
);

-- Le bot exemple n'existe plus.
DELETE FROM bots WHERE source = 'demo';
DELETE FROM trending WHERE source = 'demo';
DELETE FROM stats WHERE source = 'demo';
