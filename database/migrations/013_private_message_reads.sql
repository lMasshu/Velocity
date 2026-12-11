-- Le destinataire marque les messages à la lecture de la conversation.
ALTER TABLE private_messages ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS private_messages_unread_idx
    ON private_messages (recipient_id, sender_id, position) WHERE read_at IS NULL;
