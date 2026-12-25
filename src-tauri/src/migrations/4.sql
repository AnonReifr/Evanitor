-- Discover : début de la description et créateur des bots du Trending.
ALTER TABLE trending ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE trending ADD COLUMN creator TEXT NOT NULL DEFAULT '';
-- Studio : réglages de génération de chaque image (taille, sampler, seed…).
ALTER TABLE images ADD COLUMN meta TEXT NOT NULL DEFAULT '{}';
