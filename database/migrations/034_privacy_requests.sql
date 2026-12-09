CREATE TABLE IF NOT EXISTS privacy_officers (
    player_id UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS privacy_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID REFERENCES players(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind IN (
        'access', 'rectification', 'erasure', 'restriction', 'objection', 'portability', 'withdrawal'
    )),
    detail TEXT NOT NULL CHECK (char_length(detail) <= 2000),
    status TEXT NOT NULL CHECK (status IN (
        'awaiting_confirmation', 'received', 'needs_information', 'extended', 'completed', 'refused', 'erasing'
    )),
    confirmation_hash TEXT,
    confirmation_expires_at TIMESTAMPTZ,
    response TEXT CHECK (char_length(response) <= 4000),
    supplement TEXT CHECK (char_length(supplement) <= 2000),
    exported_json JSONB,
    export_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    due_at TIMESTAMPTZ NOT NULL DEFAULT (((now() AT TIME ZONE 'UTC') + INTERVAL '1 month') AT TIME ZONE 'UTC'),
    closed_at TIMESTAMPTZ,
    CHECK ((confirmation_hash IS NULL) = (confirmation_expires_at IS NULL))
);

ALTER TABLE privacy_requests ADD COLUMN IF NOT EXISTS supplement TEXT CHECK (char_length(supplement) <= 2000);
ALTER TABLE privacy_requests ADD COLUMN IF NOT EXISTS exported_json JSONB;
ALTER TABLE privacy_requests ADD COLUMN IF NOT EXISTS export_expires_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS privacy_requests_open_idx
    ON privacy_requests (player_id, kind) WHERE closed_at IS NULL;

CREATE INDEX IF NOT EXISTS privacy_requests_due_idx ON privacy_requests (due_at) WHERE closed_at IS NULL;

CREATE TABLE IF NOT EXISTS privacy_request_decisions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id UUID NOT NULL REFERENCES privacy_requests(id) ON DELETE CASCADE,
    officer_id UUID REFERENCES players(id) ON DELETE SET NULL,
    decision TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE players ADD COLUMN IF NOT EXISTS privacy_erasure_pending BOOLEAN NOT NULL DEFAULT FALSE
    CHECK (NOT privacy_erasure_pending OR account_status = 'banned');

ALTER TABLE private_messages ALTER COLUMN recipient_id DROP NOT NULL;
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid = 'private_messages'::regclass
            AND conname = 'private_messages_recipient_id_fkey' AND confdeltype <> 'n'
    ) THEN
        ALTER TABLE private_messages DROP CONSTRAINT private_messages_recipient_id_fkey;
        ALTER TABLE private_messages ADD CONSTRAINT private_messages_recipient_id_fkey
            FOREIGN KEY (recipient_id) REFERENCES players(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS privacy_erasure_jobs (
    request_id UUID PRIMARY KEY REFERENCES privacy_requests(id) ON DELETE CASCADE,
    email CITEXT NOT NULL,
    erased_at TIMESTAMPTZ,
    retry_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
