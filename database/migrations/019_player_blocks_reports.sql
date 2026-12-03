-- Blocages et signalements entre joueurs. Rejouable.
-- Un blocage cache les deux joueurs l'un à l'autre (profil, recherche, suggestions) ;
-- les suivis entre eux sont supprimés au moment du blocage.
CREATE TABLE IF NOT EXISTS player_blocks (
    blocker_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    blocked_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (blocker_id, blocked_id),
    CHECK (blocker_id <> blocked_id)
);
-- « Qui m'a bloqué ? » : lecture par le joueur bloqué.
CREATE INDEX IF NOT EXISTS player_blocks_blocked_idx ON player_blocks (blocked_id);

-- Signalements, traités ensuite par l'équipe (statut « open » à la création).
CREATE TABLE IF NOT EXISTS player_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    reported_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    reason VARCHAR(20) NOT NULL CHECK (reason IN ('harassment', 'hate', 'inappropriate', 'impersonation', 'spam', 'cheating', 'other')),
    message TEXT CHECK (message IS NULL OR char_length(message) <= 1000),
    status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (reporter_id <> reported_id)
);
CREATE INDEX IF NOT EXISTS player_reports_open_idx ON player_reports (created_at) WHERE status = 'open';
