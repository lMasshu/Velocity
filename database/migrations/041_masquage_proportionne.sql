-- Masquage proportionné (#210) : la zone cachée autour du départ et de l'arrivée couvre
-- environ la distance choisie, et un parcours publié par son auteur garde le rayon qu'il a
-- choisi en le publiant, « Aucun » compris.
-- - Nouvelle option de 50 m pour la carte des sorties.
-- - `publish_mask_meters` : rayon de publication d'un parcours publié (#203). Les parcours
--   déjà publiés gardent celui avec lequel leur auteur les a vus publiés.
-- - `public_mask_version` : proportions du disque avec lesquelles le tracé public a été
--   calculé (`MASK_GEOMETRY_VERSION`, core/services/trackPrivacy.ts). Les tracés existants
--   n'en ont pas : l'API les recalcule une fois, à son prochain démarrage
--   (`refreshPublicTraces`), et les montre jusque-là avec les anciennes proportions.
--   Remettre `public_track` à NULL ici les cacherait à chaque déploiement, puisque
--   migrate.sh rejoue toutes les migrations.
-- Rejouable sans risque.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/041_masquage_proportionne.sql

-- Même nom que la contrainte créée par 038 et init.sql, pour que les deux schémas restent
-- identiques. Remplacée une seule fois : migrate.sh rejoue ce fichier à chaque déploiement, et
-- chaque remplacement verrouillerait la table des joueurs le temps de la relire entière. 038,
-- rejouée avant, ne recrée pas l'ancienne contrainte : elle ne l'ajoute qu'avec sa colonne.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint
         WHERE conrelid = 'players'::regclass
           AND conname = 'players_track_mask_meters_check'
           AND pg_get_constraintdef(oid) ~ '[^0-9]50[^0-9]'
    ) THEN
        ALTER TABLE players DROP CONSTRAINT IF EXISTS players_track_mask_meters_check;
        ALTER TABLE players ADD CONSTRAINT players_track_mask_meters_check
            CHECK (track_mask_meters IN (0, 50, 100, 200, 500, 1000));
    END IF;
END $$;

ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS publish_mask_meters SMALLINT
    CHECK (publish_mask_meters IN (0, 50, 100, 200, 500, 1000));
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS public_mask_version SMALLINT;

-- Parcours publiés avant #210, ou par l'ancienne API pendant un déploiement : le rayon de leur
-- tracé public, max(200 m, carte de l'auteur), est celui qu'il a vu en publiant.
UPDATE library_routes
   SET publish_mask_meters = public_mask_meters
 WHERE publisher_id IS NOT NULL
   AND publish_mask_meters IS NULL
   AND public_mask_meters IN (0, 50, 100, 200, 500, 1000);
