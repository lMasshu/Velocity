-- Conversation individuelle entre deux joueurs qui se suivent.
CREATE TABLE IF NOT EXISTS private_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
    sender_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    recipient_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    client_message_id UUID NOT NULL,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (sender_id, client_message_id),
    CHECK (sender_id <> recipient_id),
    CHECK (char_length(body) BETWEEN 1 AND 2000 AND body ~ '[^[:space:]]')
);

CREATE INDEX IF NOT EXISTS private_messages_pair_position_idx
    ON private_messages ((LEAST(sender_id, recipient_id)), (GREATEST(sender_id, recipient_id)), position DESC);

CREATE INDEX IF NOT EXISTS private_messages_recipient_idx ON private_messages (recipient_id);
