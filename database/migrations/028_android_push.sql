CREATE TABLE IF NOT EXISTS push_preferences (
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    category TEXT NOT NULL CHECK (category IN ('messages', 'quests', 'raids')),
    PRIMARY KEY (player_id, category)
);

CREATE TABLE IF NOT EXISTS push_installations (
    id UUID PRIMARY KEY,
    player_id UUID REFERENCES players(id) ON DELETE CASCADE,
    secret_hash TEXT NOT NULL,
    binding_id UUID NOT NULL DEFAULT gen_random_uuid(),
    token TEXT UNIQUE,
    channels TEXT[] NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (player_id IS NOT NULL OR token IS NULL)
);
CREATE INDEX IF NOT EXISTS push_installations_player_idx ON push_installations (player_id) WHERE token IS NOT NULL;

CREATE TABLE IF NOT EXISTS push_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    category TEXT NOT NULL CHECK (category IN ('messages', 'quests', 'raids')),
    event_key TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    UNIQUE (player_id, category, event_key)
);

CREATE TABLE IF NOT EXISTS push_deliveries (
    event_id UUID NOT NULL REFERENCES push_events(id) ON DELETE CASCADE,
    installation_id UUID NOT NULL REFERENCES push_installations(id) ON DELETE CASCADE,
    binding_id UUID NOT NULL,
    due_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    lease UUID,
    attempts INTEGER NOT NULL DEFAULT 0,
    finished BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (event_id, installation_id)
);
CREATE INDEX IF NOT EXISTS push_deliveries_due_idx ON push_deliveries (due_at) WHERE NOT finished;

CREATE OR REPLACE FUNCTION enqueue_android_push(recipient UUID, kind TEXT, source_key TEXT, deadline TIMESTAMPTZ)
RETURNS void LANGUAGE SQL AS $$
    WITH eligible AS MATERIALIZED (
      SELECT i.id, i.binding_id
      FROM push_installations i JOIN push_preferences p ON p.player_id = i.player_id
      WHERE i.player_id = recipient AND p.category = kind
        AND i.token IS NOT NULL AND kind = ANY(i.channels)
    ), event AS (
      INSERT INTO push_events (player_id, category, event_key, expires_at)
      SELECT recipient, kind, source_key, deadline
      WHERE deadline > now() AND EXISTS (SELECT FROM eligible)
      ON CONFLICT DO NOTHING
      RETURNING id
    )
    INSERT INTO push_deliveries (event_id, installation_id, binding_id)
    SELECT event.id, eligible.id, eligible.binding_id FROM event CROSS JOIN eligible;
$$;

CREATE OR REPLACE FUNCTION enqueue_private_message_push() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM enqueue_android_push(NEW.recipient_id, 'messages', NEW.id::text, NEW.created_at + interval '24 hours');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER private_message_push AFTER INSERT ON private_messages
FOR EACH ROW EXECUTE FUNCTION enqueue_private_message_push();
