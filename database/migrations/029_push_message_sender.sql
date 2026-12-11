-- Liste identique à 046_apercu_messages_push.sql : migrate.sh rejoue chaque migration, et une
-- liste plus courte échouerait dès qu'un joueur aurait activé une préférence plus récente.
ALTER TABLE push_preferences
    DROP CONSTRAINT IF EXISTS push_preferences_category_check,
    ADD CONSTRAINT push_preferences_category_check
    CHECK (category IN ('messages', 'quests', 'raids', 'messageSender', 'messageContent'));
