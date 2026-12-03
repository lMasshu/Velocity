ALTER TABLE raid_cycle_configs
    ADD COLUMN IF NOT EXISTS boss_image BYTEA,
    ADD COLUMN IF NOT EXISTS boss_image_mime VARCHAR(20);
