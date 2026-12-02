-- Le déploiement rejoue toutes les migrations : cette liste suit celle de 015 (trail),
-- sinon la contrainte recréée ici refuserait les sorties de trail déjà enregistrées.
ALTER TABLE activities
    DROP CONSTRAINT IF EXISTS activities_activity_type_check,
    ADD CONSTRAINT activities_activity_type_check
        CHECK (activity_type IN ('walk', 'run', 'trail', 'bike', 'hike', 'swim'));
