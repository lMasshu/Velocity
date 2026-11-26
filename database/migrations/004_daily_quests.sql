CREATE TABLE IF NOT EXISTS daily_quests (
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    quest_day DATE NOT NULL,
    attempt JSONB NOT NULL,
    PRIMARY KEY (player_id, quest_day)
);
