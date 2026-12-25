-- La liste des lorebooks montre leur image, leur couleur et leur usage ; kind sépare les lorebooks des scripts en code.
ALTER TABLE lorebooks ADD COLUMN theme TEXT NOT NULL DEFAULT '';
ALTER TABLE lorebooks ADD COLUMN image_url TEXT NOT NULL DEFAULT '';
ALTER TABLE lorebooks ADD COLUMN messages INTEGER;
ALTER TABLE lorebooks ADD COLUMN kind TEXT NOT NULL DEFAULT 'lorebook';
