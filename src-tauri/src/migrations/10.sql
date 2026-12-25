-- Studio : les images de ComfyUI (le dossier output et celles de l'app), et la file de l'app, qui survit à une fermeture.
CREATE TABLE studio_images (
  id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, folder TEXT NOT NULL DEFAULT '', group_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'image',
  width INTEGER, height INTEGER, bytes INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, meta TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'done', perso INTEGER NOT NULL DEFAULT 0, own INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX studio_images_group ON studio_images (group_id);
CREATE INDEX studio_images_at ON studio_images (at);
CREATE TABLE studio_jobs (
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL, position INTEGER NOT NULL, prompt_id TEXT, status TEXT NOT NULL DEFAULT 'new',
  settings TEXT NOT NULL, target TEXT, error TEXT, detail TEXT, created INTEGER NOT NULL
);
CREATE INDEX studio_jobs_group ON studio_jobs (group_id, position);
