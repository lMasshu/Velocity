-- Le déploiement rejoue toutes les migrations : cette liste suit celles de 015 et 016,
-- sinon la contrainte recréée ici refuserait les sorties déjà enregistrées dans ces sports.
ALTER TABLE activities
    DROP CONSTRAINT IF EXISTS activities_activity_type_check,
    ADD CONSTRAINT activities_activity_type_check
        CHECK (activity_type IN ('walk', 'run', 'trail', 'bike', 'mtb', 'hike', 'swim', 'cross-country-ski'));
