ALTER TABLE players
    ADD COLUMN IF NOT EXISTS featured_achievement_ids TEXT[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(featured_achievement_ids) <= 3);
