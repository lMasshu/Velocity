ALTER TABLE push_preferences
    DROP CONSTRAINT IF EXISTS push_preferences_category_check,
    ADD CONSTRAINT push_preferences_category_check
    CHECK (category IN ('messages', 'quests', 'raids', 'messageSender'));
