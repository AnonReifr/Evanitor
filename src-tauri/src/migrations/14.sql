-- Un partage n'est plus seulement un bot : lorebooks et prompts aussi. La table est recopiée telle quelle, sans son lien vers « bots ».
CREATE TABLE teams_all (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('bot', 'lorebook', 'prompts')),
  role TEXT NOT NULL CHECK (role IN ('owner', 'friend')),
  owner_name TEXT NOT NULL DEFAULT '',
  known TEXT,
  ended INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
INSERT INTO teams_all SELECT bot_id, 'bot', role, owner_name, known, ended, created_at FROM teams;
DROP TABLE teams;
ALTER TABLE teams_all RENAME TO teams;
-- Les prompts qu'on se passe entre amis : une liste par groupe.
CREATE TABLE prompt_boards (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,           -- JSON : SharedPrompt[]
  created_at TEXT NOT NULL
);
