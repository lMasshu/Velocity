ALTER TABLE raids
    ADD COLUMN IF NOT EXISTS opens_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS territory GEOMETRY(MultiPolygon, 4326);

UPDATE raids SET opens_at = created_at WHERE opens_at IS NULL;
UPDATE raids SET finished_at = expires_at WHERE status = 'expired' AND finished_at IS NULL;
ALTER TABLE raids ALTER COLUMN opens_at SET DEFAULT now(), ALTER COLUMN opens_at SET NOT NULL;

CREATE TABLE IF NOT EXISTS raid_recordings (
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    recording_id UUID NOT NULL,
    sport TEXT NOT NULL CHECK (sport IN ('run', 'bike', 'swim')),
    PRIMARY KEY (player_id, recording_id)
);

CREATE TABLE IF NOT EXISTS raid_batches (
    player_id UUID NOT NULL,
    recording_id UUID NOT NULL,
    sequence INTEGER NOT NULL CHECK (sequence >= 0),
    payload_hash TEXT NOT NULL,
    receipt JSONB NOT NULL,
    PRIMARY KEY (player_id, recording_id, sequence),
    FOREIGN KEY (player_id, recording_id) REFERENCES raid_recordings ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS raid_contributions (
    player_id UUID NOT NULL,
    recording_id UUID NOT NULL,
    sequence INTEGER NOT NULL,
    raid_id UUID NOT NULL REFERENCES raids(id) ON DELETE CASCADE,
    confirmed_damage BIGINT NOT NULL CHECK (confirmed_damage > 0),
    applied_damage BIGINT NOT NULL CHECK (applied_damage BETWEEN 0 AND confirmed_damage),
    PRIMARY KEY (player_id, recording_id, sequence, raid_id),
    FOREIGN KEY (player_id, recording_id, sequence) REFERENCES raid_batches ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS raid_contributions_raid_player_idx ON raid_contributions (raid_id, player_id);
