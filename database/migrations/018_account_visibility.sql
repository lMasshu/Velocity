-- Visibilité du compte, choisie dans les Paramètres. Privé : hors amis (suivi réciproque),
-- le profil ne montre que son en-tête, sans statistiques ni abonnés et abonnements.
-- Rejouable ; les comptes existants restent publics.
ALTER TABLE players
    ADD COLUMN IF NOT EXISTS account_visibility VARCHAR(10) NOT NULL DEFAULT 'public';
ALTER TABLE players
    DROP CONSTRAINT IF EXISTS players_account_visibility_check,
    ADD CONSTRAINT players_account_visibility_check
        CHECK (account_visibility IN ('public', 'private'));
