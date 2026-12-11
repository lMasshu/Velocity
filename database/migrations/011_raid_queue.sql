CREATE TABLE IF NOT EXISTS raid_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    recording_id UUID NOT NULL,
    sequence INTEGER NOT NULL CHECK (sequence >= 0),
    sport TEXT NOT NULL CHECK (sport IN ('run', 'bike', 'swim')),
    payload_hash TEXT NOT NULL,
    payload JSONB,
    received_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    publish_after TIMESTAMPTZ NOT NULL DEFAULT now(),
    receipt JSONB,
    UNIQUE (player_id, recording_id, sequence)
);
CREATE INDEX IF NOT EXISTS raid_jobs_pending_idx ON raid_jobs (publish_after) WHERE receipt IS NULL;
ALTER TABLE raid_jobs
    ADD COLUMN IF NOT EXISTS failed_attempts INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS last_error TEXT;
ALTER TABLE raids ADD COLUMN IF NOT EXISTS state_version BIGINT NOT NULL DEFAULT 0;
