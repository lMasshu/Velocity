-- VTT et ski de fond : sports enregistrables par le téléphone.
-- Rejouable ; même liste que init.sql, 009 et 015, rejouées avant cette migration.
ALTER TABLE activities
    DROP CONSTRAINT IF EXISTS activities_activity_type_check,
    ADD CONSTRAINT activities_activity_type_check
        CHECK (activity_type IN ('walk', 'run', 'trail', 'bike', 'mtb', 'hike', 'swim', 'cross-country-ski'));
