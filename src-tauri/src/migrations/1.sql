CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL              -- JSON
);

CREATE TABLE bots (
  id               TEXT PRIMARY KEY,
  janitor_id       TEXT UNIQUE,    -- UUID du bot sur Janitor
  title            TEXT NOT NULL DEFAULT '',
  chat_name        TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'idee'
                   CHECK (status IN ('idee','fiche','images','bio','pret','publie')),
  source           TEXT NOT NULL DEFAULT 'local' CHECK (source IN ('local','import','demo')),
  concept          TEXT,           -- JSON Concept
  sections         TEXT NOT NULL,  -- JSON PersonalitySections
  personality_raw  TEXT,           -- texte libre, prioritaire sur sections
  scenario         TEXT NOT NULL DEFAULT '',
  example_dialogs  TEXT NOT NULL DEFAULT '',
  tags             TEXT NOT NULL DEFAULT '[]',
  custom_tags      TEXT NOT NULL DEFAULT '[]',
  show_definition  INTEGER NOT NULL DEFAULT 0,
  allow_proxy      INTEGER NOT NULL DEFAULT 0,
  visibility       TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public')),
  bio              TEXT NOT NULL,  -- JSON BioDoc
  script           TEXT NOT NULL,  -- JSON ScriptDoc
  avatar_url       TEXT,
  attitude         TEXT NOT NULL DEFAULT '',
  avatar_style     TEXT NOT NULL DEFAULT '',
  media_folder     TEXT NOT NULL DEFAULT '',
  media_folder_id  TEXT,
  planned_at       TEXT,
  published_at     TEXT,
  chats            INTEGER,
  remote_tokens    INTEGER,
  bio_image_count  INTEGER,
  checklist        TEXT NOT NULL DEFAULT '{}',
  remote           TEXT NOT NULL DEFAULT '{}', -- JSON : dernières valeurs connues sur Janitor
  folder           TEXT NOT NULL UNIQUE,  -- sous-dossier de bots/
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  CHECK (show_definition = 0 OR allow_proxy = 1)
);

CREATE TABLE messages (
  id          TEXT PRIMARY KEY,
  bot_id      TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  card_title  TEXT NOT NULL DEFAULT '',
  content     TEXT NOT NULL DEFAULT '',
  is_custom   INTEGER NOT NULL DEFAULT 0,
  is_selected INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX messages_bot ON messages(bot_id, position);

CREATE TABLE images (
  id         TEXT PRIMARY KEY,
  bot_id     TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  slot       TEXT NOT NULL,
  position   INTEGER NOT NULL DEFAULT 0,
  file       TEXT NOT NULL,        -- nom de fichier seul
  is_private INTEGER NOT NULL DEFAULT 0,
  qc         TEXT NOT NULL DEFAULT '{}',
  qc_status  TEXT NOT NULL DEFAULT 'todo' CHECK (qc_status IN ('todo','ok','rejected')),
  media_url  TEXT NOT NULL DEFAULT '',
  chosen     INTEGER NOT NULL DEFAULT 0,
  prompt     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  -- Une image du dossier perso est toujours privée et n'a jamais d'URL publique.
  CHECK ((slot = 'perso') = (is_private = 1)),
  CHECK (is_private = 0 OR media_url = '')
);
CREATE INDEX images_bot ON images(bot_id, slot, position);

CREATE TABLE versions (
  id         TEXT PRIMARY KEY,
  bot_id     TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  origin     TEXT NOT NULL CHECK (origin IN ('local','remote')),
  note       TEXT NOT NULL DEFAULT '',
  snapshot   TEXT NOT NULL,        -- JSON
  created_at TEXT NOT NULL
);
CREATE INDEX versions_bot ON versions(bot_id, created_at);

CREATE TABLE concepts (
  id         TEXT PRIMARY KEY,
  data       TEXT NOT NULL,        -- JSON Concept
  status     TEXT NOT NULL DEFAULT 'proposed'
             CHECK (status IN ('proposed','accepted','dismissed')),
  bot_id     TEXT REFERENCES bots(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE trending (
  id           TEXT PRIMARY KEY,
  range        TEXT NOT NULL CHECK (range IN ('24h','weekly')),
  rank         INTEGER NOT NULL,
  title        TEXT NOT NULL DEFAULT '',
  tags         TEXT NOT NULL DEFAULT '[]',
  bio_images   INTEGER,
  tokens       INTEGER,
  chats        INTEGER,
  avatar_style TEXT NOT NULL DEFAULT '',
  avatar_url   TEXT,
  bio_tone     TEXT NOT NULL DEFAULT '',
  url          TEXT NOT NULL DEFAULT '',
  source       TEXT NOT NULL,
  fetched_at   TEXT NOT NULL
);

CREATE TABLE tag_stats (
  tag        TEXT PRIMARY KEY,
  total      INTEGER,
  top_chats  INTEGER,
  top_title  TEXT NOT NULL DEFAULT '',
  source     TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

CREATE TABLE stats (
  id                   TEXT PRIMARY KEY,
  bot_id               TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  range                TEXT NOT NULL CHECK (range IN ('7d','all')),
  taken_at             TEXT NOT NULL,
  source               TEXT NOT NULL,
  chats                INTEGER,    -- compteur de la carte = vraie valeur
  new_chats            INTEGER,    -- Analytics, sous-évalué (web uniquement)
  page_views           INTEGER,
  chat_rate            REAL,
  messages_per_chatter REAL,
  session_seconds      REAL,
  favorites            INTEGER,
  quick_skips          REAL
);
CREATE INDEX stats_bot ON stats(bot_id, range, taken_at);

CREATE TABLE endpoints (
  op         TEXT PRIMARY KEY,
  config     TEXT NOT NULL,        -- JSON EndpointConfig
  updated_at TEXT NOT NULL
);

CREATE TABLE discovery (
  id           TEXT PRIMARY KEY,
  at           TEXT NOT NULL,
  method       TEXT NOT NULL,
  url          TEXT NOT NULL,
  status       INTEGER,
  request_body TEXT NOT NULL DEFAULT '',
  sample       TEXT NOT NULL DEFAULT ''
);

CREATE TABLE action_log (
  id        TEXT PRIMARY KEY,
  at        TEXT NOT NULL,
  bot_id    TEXT,                  -- conservé même si le bot est supprimé
  bot_title TEXT NOT NULL DEFAULT '',
  action    TEXT NOT NULL,
  field     TEXT NOT NULL DEFAULT '',
  before    TEXT,
  after     TEXT NOT NULL DEFAULT '',
  ok        INTEGER NOT NULL,
  detail    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX action_log_at ON action_log(at);
