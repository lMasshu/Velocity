-- Bannière de profil (#168) : France ou événement de l'administration atteint.
-- Comme le cadre (035_recompenses.sql), son déblocage n'est pas stocké : seul le choix équipé
-- l'est, sur le compte. Rejouable sans risque.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/036_recompenses_banniere.sql

-- Identifiant du catalogue (apps/api/src/core/services/rewards.ts) ; NULL : aucune.
ALTER TABLE players ADD COLUMN IF NOT EXISTS equipped_banner TEXT CHECK (char_length(equipped_banner) <= 80);
