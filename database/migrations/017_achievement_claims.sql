CREATE TABLE IF NOT EXISTS player_achievement_claims (
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    achievement_id TEXT NOT NULL,
    claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    xp_awarded INTEGER NOT NULL CHECK (xp_awarded > 0),
    PRIMARY KEY (player_id, achievement_id)
);
