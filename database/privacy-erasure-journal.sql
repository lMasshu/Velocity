-- À appliquer sur une base distincte, hors du cycle de restauration de l’API.
-- Ne stocke ni adresse e-mail ni contenu des demandes.
CREATE TABLE IF NOT EXISTS privacy_erasure_journal (
    player_id UUID PRIMARY KEY,
    request_id UUID NOT NULL UNIQUE,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
