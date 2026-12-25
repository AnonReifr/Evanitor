-- Nombre de messages échangés : c'est lui que les cartes de Janitor montrent, pas le nombre de chats.
ALTER TABLE bots ADD COLUMN message_count INTEGER;
ALTER TABLE trending ADD COLUMN message_count INTEGER;
