-- Notifications de jeu, en plus de « X te suit » : ouverture et défaite d'un boss de raid,
-- quête terminée (avec les trophées qu'elle débloque) et trophée débloqué par une sortie.
-- Rejouable sans risque (relancé à chaque déploiement).
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/026_game_notifications.sql

-- Seul un suivi a un auteur : les événements de jeu n'en ont pas.
ALTER TABLE notifications ALTER COLUMN actor_id DROP NOT NULL;
-- Détails affichés (nom du boss, XP gagnée, trophées…)
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}'::jsonb;
-- Identifiant de l'événement (raid, quête, trophée) : un événement rejoué ne notifie qu'une fois.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS dedupe_key TEXT;

-- Même liste qu'init.sql, 030_equipes_duels.sql et 035_recompenses.sql : init.sql puis toutes les migrations sont
-- rejoués à chaque déploiement, et une liste plus courte ici refuserait les notifications
-- d'équipe et de duel déjà enregistrées.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'follow', 'raid_started', 'raid_defeated', 'quest_completed', 'achievement',
    'team_invitation', 'duel_received', 'duel_selected', 'duel_closed',
    'reward_unlocked'
));
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_actor_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_actor_check CHECK (
    (type = 'follow') = (actor_id IS NOT NULL)
    AND (type = 'follow') = (dedupe_key IS NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS notifications_event_uniq
    ON notifications (player_id, type, dedupe_key) WHERE dedupe_key IS NOT NULL;
