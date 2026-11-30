-- Notifications des joueurs (pour l'instant : « X a commencé à te suivre »).
-- À appliquer sur une base créée avant l'ajout de la table (init.sql l'inclut déjà
-- pour les nouvelles bases). Rejouable sans risque.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/006_notifications.sql
CREATE TABLE IF NOT EXISTS notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Destinataire
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    type VARCHAR(20) NOT NULL CHECK (type IN ('follow')),
    -- Joueur à l'origine de l'événement (celui qui suit)
    actor_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- NULL tant que la notification n'a pas été lue
    read_at TIMESTAMPTZ,
    CHECK (player_id <> actor_id),
    -- Un seul « X te suit » par couple : un nouveau suivi ravive la notification existante
    UNIQUE (player_id, type, actor_id)
);

-- Liste des notifications d'un joueur, la plus récente en premier
CREATE INDEX IF NOT EXISTS notifications_player_created_idx
    ON notifications (player_id, created_at DESC);

-- Rattrapage : les suivis antérieurs à cette table reçoivent leur notification « X te suit »
-- (non lue, datée du suivi). ON CONFLICT : rejouer la migration ne crée aucun doublon
-- et ne remet pas en « non lue » une notification déjà lue.
INSERT INTO notifications (player_id, type, actor_id, created_at)
SELECT f.followed_id, 'follow', f.follower_id, f.created_at
  FROM follows f
ON CONFLICT (player_id, type, actor_id) DO NOTHING;
