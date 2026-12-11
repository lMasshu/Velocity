-- Récompenses des défis collectifs et du niveau (#168) : cadres d'avatar.
-- Les déblocages ne sont pas stockés : ils se déduisent du niveau et de raid_contributions.
-- Seul le cadre équipé est enregistré, sur le compte. Rejouable sans risque.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/035_recompenses.sql

-- Cadre d'avatar équipé, identifiant du catalogue (apps/api/src/core/services/rewards.ts) ; NULL : aucun.
ALTER TABLE players ADD COLUMN IF NOT EXISTS equipped_frame TEXT CHECK (char_length(equipped_frame) <= 80);

-- Notification « Récompense débloquée », dédoublonnée par l'identifiant de la récompense.
-- Même liste qu'init.sql, 026_game_notifications.sql et 030_equipes_duels.sql : init.sql puis
-- toutes les migrations sont rejoués à chaque déploiement, et une liste plus courte dans l'un
-- d'eux refuserait les notifications déjà enregistrées.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'follow', 'raid_started', 'raid_defeated', 'quest_completed', 'achievement',
    'team_invitation', 'duel_received', 'duel_selected', 'duel_closed',
    'reward_unlocked'
));
