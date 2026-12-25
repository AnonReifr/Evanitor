-- Studio en ligne : le moteur de chaque image, la tâche partagée par une série de quatre, et l'heure de l'envoi.
ALTER TABLE studio_jobs ADD COLUMN engine TEXT NOT NULL DEFAULT 'comfy';
ALTER TABLE studio_jobs ADD COLUMN batch TEXT;
ALTER TABLE studio_jobs ADD COLUMN sent_at INTEGER;
