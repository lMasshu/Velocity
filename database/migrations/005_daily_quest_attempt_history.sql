ALTER TABLE daily_quests
    ADD COLUMN IF NOT EXISTS attempt_history JSONB NOT NULL DEFAULT '{}'::jsonb;
