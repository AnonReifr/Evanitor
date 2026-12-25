-- Musique de la fiche (identifiant SoundCloud) et lorebooks à relier au prochain envoi (NULL = inchangés).
ALTER TABLE bots ADD COLUMN music TEXT NOT NULL DEFAULT '';
ALTER TABLE bots ADD COLUMN lorebooks TEXT;

-- Lorebooks en cours d'écriture : rien ne part sur Janitor avant Publish.
CREATE TABLE lorebook_drafts (
  id         TEXT PRIMARY KEY,
  janitor_id TEXT UNIQUE,
  data       TEXT NOT NULL,           -- JSON : LorebookDoc
  updated_at TEXT NOT NULL
);
