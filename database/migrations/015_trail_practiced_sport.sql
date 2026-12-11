-- Rejouable : le déploiement relance toutes les migrations à chaque mise à jour.

-- Trail : sport enregistrable par le téléphone (même liste que 009).
ALTER TABLE activities
    DROP CONSTRAINT IF EXISTS activities_activity_type_check,
    ADD CONSTRAINT activities_activity_type_check
        CHECK (activity_type IN ('walk', 'run', 'trail', 'bike', 'mtb', 'hike', 'swim', 'cross-country-ski'));

-- Sport pratiqué déclaré par le joueur dans les Paramètres, affiché sur son profil
-- et sur son profil public ; NULL tant qu'il n'est pas renseigné.
ALTER TABLE players ADD COLUMN IF NOT EXISTS practiced_sport VARCHAR(30);
ALTER TABLE players
    DROP CONSTRAINT IF EXISTS players_practiced_sport_check,
    ADD CONSTRAINT players_practiced_sport_check
        CHECK (practiced_sport IN ('run', 'trail', 'ultra-trail', 'bike', 'mtb', 'walk', 'nordic-walking', 'hike', 'swim', 'triathlon', 'duathlon', 'biathlon', 'cross-country-ski', 'orienteering'));
