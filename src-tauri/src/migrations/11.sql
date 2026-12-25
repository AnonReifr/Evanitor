-- Bots faits à plusieurs. Le code d'invitation est dans le trousseau, jamais ici.
CREATE TABLE teams (
  bot_id TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'friend')),
  owner_name TEXT NOT NULL DEFAULT '',
  known TEXT,
  ended INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
