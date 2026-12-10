-- Bibliothèque de parcours masquée (#120, étape 2) : un parcours communautaire est montré
-- sans le départ ni l'arrivée de la sortie qui l'a créé.
-- Le tracé exact (`track`, `start_point`, `end_point`) ne sert plus qu'à reconnaître les
-- sorties qui suivent le parcours. Ce que voient les joueurs est calculé par l'API
-- (core/services/trackPrivacy.ts, `libraryRouteTrace`) avec le rayon de l'auteur, 200 m au
-- moins, et sa graine : le même disque que sur sa carte, montrée à ses abonnés.
-- Après cette migration, les parcours restent cachés jusqu'au redémarrage de l'API : elle
-- retrouve l'auteur des parcours existants et calcule leur tracé public (`completeLegacyRoutes`
-- puis `refreshPublicTraces`, pgRouteLibraryRepo.ts), y compris pour ceux que l'ancienne API
-- crée encore entre la migration et son remplacement. Rejouable sans risque.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/039_bibliotheque_masquee.sql

-- Joueur de la sortie qui a créé le parcours : son réglage masque le tracé public.
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS founder_id UUID REFERENCES players(id) ON DELETE SET NULL;
-- Morceaux visibles : NULL tant que l'API ne les a pas calculés, vide si moins de 200 m
-- restent visibles (le parcours n'est alors ni listé ni ouvert).
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS public_track GEOMETRY(MultiLineString, 4326);
-- Premier point visible : distance, rayon de recherche et tri « le plus proche ».
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS public_start GEOGRAPHY(Point, 4326);
-- Rayon appliqué au tracé public, comparé au réglage actuel de l'auteur pour le recalculer.
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS public_mask_meters SMALLINT;

CREATE INDEX IF NOT EXISTS library_routes_public_start_gist_idx ON library_routes USING GIST (public_start);
CREATE INDEX IF NOT EXISTS library_routes_founder_idx ON library_routes (founder_id);
