-- Aperçu des messages dans la notification Android : préférence « messageContent »,
-- coupée par défaut. Même liste que 029_push_message_sender.sql et init.sql, que
-- migrate.sh rejoue aussi.
ALTER TABLE push_preferences
    DROP CONSTRAINT IF EXISTS push_preferences_category_check,
    ADD CONSTRAINT push_preferences_category_check
    CHECK (category IN ('messages', 'quests', 'raids', 'messageSender', 'messageContent'));
