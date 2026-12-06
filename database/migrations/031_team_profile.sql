-- Profil d'équipe (#154) : identité éditable par le capitaine, avec un délai par champ.
-- Rejouable sans risque ; appliquer également la définition de `teams` dans init.sql.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/031_team_profile.sql

ALTER TABLE teams ADD COLUMN IF NOT EXISTS name_changed_at TIMESTAMPTZ;
ALTER TABLE teams ADD COLUMN IF NOT EXISTS avatar_image BYTEA;
ALTER TABLE teams ADD COLUMN IF NOT EXISTS avatar_mime VARCHAR(20);
ALTER TABLE teams ADD COLUMN IF NOT EXISTS avatar_updated_at TIMESTAMPTZ;
ALTER TABLE teams ADD COLUMN IF NOT EXISTS avatar_changed_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'teams_profile_avatar_check'
           AND conrelid = 'teams'::regclass
    ) THEN
        ALTER TABLE teams ADD CONSTRAINT teams_profile_avatar_check CHECK (
            (avatar_image IS NULL AND avatar_mime IS NULL AND avatar_updated_at IS NULL)
            OR
            (avatar_image IS NOT NULL
             AND avatar_mime IS NOT NULL
             AND avatar_mime IN ('image/jpeg', 'image/png', 'image/webp')
             AND avatar_updated_at IS NOT NULL)
        );
    END IF;
END $$;
