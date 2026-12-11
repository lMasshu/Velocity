-- Mot de passe oublié : liens de réinitialisation à usage unique et fermeture des sessions.
-- Seule l'empreinte SHA-256 du jeton envoyé par e-mail est conservée, avec son expiration
-- (30 minutes) et sa date d'utilisation. Un nouveau lien expire les précédents du compte.
-- `players.session_version` est signée dans chaque jeton de session : la réinitialisation
-- l'incrémente, ce qui ferme les sessions ouvertes (jetons sans version : 0).
-- Appliquer avant de relancer l'API, qui lit `session_version` à chaque requête.
-- Rejouable sans risque.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/042_mot_de_passe_oublie.sql

ALTER TABLE players ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token_hash TEXT PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    user_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx ON password_reset_tokens(user_id, created_at);
