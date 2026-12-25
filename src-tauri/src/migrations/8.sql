-- Les relevés gardent aussi le nombre de messages : c'est le chiffre des cartes de Janitor.
ALTER TABLE stats ADD COLUMN message_count INTEGER;
