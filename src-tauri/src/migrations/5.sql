-- Le content rating (Limited / Limitless) est un réglage à part chez Janitor, pas un tag.
ALTER TABLE bots ADD COLUMN nsfw INTEGER NOT NULL DEFAULT 1;
UPDATE bots SET nsfw = 0 WHERE EXISTS (SELECT 1 FROM json_each(bots.tags) WHERE lower(value) = 'limited');
UPDATE bots SET tags = (SELECT json_group_array(value) FROM json_each(bots.tags) WHERE lower(value) NOT IN ('limited', 'limitless'));
-- Tous les messages partent sur Janitor, dans l'ordre : le message choisi devient le premier.
UPDATE messages SET position = -1 WHERE is_selected = 1;
