CREATE TABLE IF NOT EXISTS raid_cycle_configs (
    code TEXT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    max_health BIGINT NOT NULL CHECK (max_health > 0),
    reward_xp INTEGER NOT NULL CHECK (reward_xp > 0),
    territory GEOMETRY(MultiPolygon, 4326) NOT NULL
);

ALTER TABLE raids
    ADD COLUMN IF NOT EXISTS cycle_code TEXT REFERENCES raid_cycle_configs(code),
    ADD COLUMN IF NOT EXISTS reward_xp INTEGER CHECK (reward_xp > 0);

CREATE UNIQUE INDEX IF NOT EXISTS raids_cycle_opening_uniq ON raids (cycle_code, opens_at);

CREATE TABLE IF NOT EXISTS raid_reward_receipts (
    raid_id UUID NOT NULL REFERENCES raids(id),
    player_id UUID NOT NULL REFERENCES players(id),
    xp INTEGER NOT NULL CHECK (xp > 0),
    PRIMARY KEY (raid_id, player_id)
);
