-- Carte des sorties montrée aux abonnés, départ et arrivée masqués (#120).
-- Le réglage vaut pour toutes les sorties du joueur, anciennes comprises. La carte reste
-- cachée tant que le joueur ne la montre pas (protection des données par défaut).
-- La graine tire le décalage du disque masqué (core/services/trackPrivacy.ts) : jamais
-- renvoyée par l'API. Chaque compte existant reçoit la sienne. Rejouable sans risque.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/038_carte_abonnes.sql

-- 'owner' : carte visible du joueur seul ; 'followers' : aussi de ses abonnés.
ALTER TABLE players ADD COLUMN IF NOT EXISTS track_visibility VARCHAR(10) NOT NULL DEFAULT 'owner'
    CHECK (track_visibility IN ('owner', 'followers'));
-- Rayon masqué autour du départ et de l'arrivée, en mètres (0 : rien de masqué).
ALTER TABLE players ADD COLUMN IF NOT EXISTS track_mask_meters SMALLINT NOT NULL DEFAULT 200
    CHECK (track_mask_meters IN (0, 100, 200, 500, 1000));
ALTER TABLE players ADD COLUMN IF NOT EXISTS track_mask_seed UUID NOT NULL DEFAULT gen_random_uuid();

-- Ancien rayon choisi sortie par sortie (027) : remplacé par le réglage du compte, plus lu
-- par l'API. Conservé pour ne pas casser une API encore en service pendant le déploiement.
COMMENT ON COLUMN activities.privacy_radius_meters IS
    'Ancien rayon par sortie (027), plus lu depuis #120 : voir players.track_mask_meters';
