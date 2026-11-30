-- Photo de profil des joueurs, stockée avec le compte (image déjà réduite à 256×256 par l'appli).
-- À appliquer sur une base créée avant l'ajout des colonnes (init.sql les inclut déjà
-- pour les nouvelles bases). Rejouable sans risque.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/007_player_avatar.sql
ALTER TABLE players
    ADD COLUMN IF NOT EXISTS avatar_image BYTEA,
    ADD COLUMN IF NOT EXISTS avatar_mime VARCHAR(20),
    ADD COLUMN IF NOT EXISTS avatar_updated_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'players_avatar_check') THEN
        ALTER TABLE players ADD CONSTRAINT players_avatar_check CHECK (
            -- Les trois colonnes sont renseignées ensemble, ou vides ensemble
            (avatar_image IS NULL) = (avatar_mime IS NULL)
            AND (avatar_image IS NULL) = (avatar_updated_at IS NULL)
            AND (avatar_mime IS NULL OR avatar_mime IN ('image/jpeg', 'image/png', 'image/webp'))
            AND (avatar_image IS NULL OR octet_length(avatar_image) <= 262144)
        );
    END IF;
END $$;
