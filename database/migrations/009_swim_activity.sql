ALTER TABLE activities
    DROP CONSTRAINT IF EXISTS activities_activity_type_check,
    ADD CONSTRAINT activities_activity_type_check
        CHECK (activity_type IN ('walk', 'run', 'bike', 'hike', 'swim'));
