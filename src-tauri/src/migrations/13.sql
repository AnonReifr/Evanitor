-- Dossiers des lorebooks : rangés ici seulement, Janitor n'en sait rien. Pas de lien vers « lorebooks », refait à chaque lecture du compte.
CREATE TABLE lorebook_folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE lorebook_places (
  lorebook_id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL REFERENCES lorebook_folders(id) ON DELETE CASCADE
);
