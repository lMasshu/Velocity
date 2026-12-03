-- Rôles administrateurs et socle de modération des comptes
ALTER TABLE players
    ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'player'
        CHECK (role IN ('player', 'admin')),
    ADD COLUMN IF NOT EXISTS account_status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (account_status IN ('active', 'suspended', 'banned')),
    ADD COLUMN IF NOT EXISTS suspended_until TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS moderation_note TEXT
        CHECK (moderation_note IS NULL OR char_length(moderation_note) <= 1000);

CREATE INDEX IF NOT EXISTS players_role_admin_idx
    ON players (id) WHERE role = 'admin';

CREATE INDEX IF NOT EXISTS players_account_status_idx
    ON players (account_status) WHERE account_status <> 'active';

-- Journal d'audit des actions de modération (immuable)
CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_id UUID NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
    action VARCHAR(40) NOT NULL,
    target_type VARCHAR(20) NOT NULL CHECK (target_type IN ('player', 'report', 'activity', 'raid')),
    target_id UUID NOT NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_audit_logs_created_idx
    ON admin_audit_logs (created_at DESC);

-- Journal des sorties rejetées par AntiCheatService (radar anti-triche + suivi faux positifs GPS)
CREATE TABLE IF NOT EXISTS activity_rejections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    activity_type VARCHAR(20) NOT NULL,
    distance_meters INTEGER NOT NULL DEFAULT 0 CHECK (distance_meters >= 0),
    duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
    speed_kmh NUMERIC(6, 1),
    reason TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS activity_rejections_player_created_idx
    ON activity_rejections (player_id, created_at DESC);

CREATE INDEX IF NOT EXISTS activity_rejections_created_idx
    ON activity_rejections (created_at DESC);

-- Historique des avertissements émis par l'équipe de modération
CREATE TABLE IF NOT EXISTS player_warnings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    admin_id UUID NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
    reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS player_warnings_player_created_idx
    ON player_warnings (player_id, created_at DESC);

-- Illustration optionnelle des boss de raid (JPEG/PNG/WebP, 1 Mo max)
ALTER TABLE raids
    ADD COLUMN IF NOT EXISTS boss_image BYTEA,
    ADD COLUMN IF NOT EXISTS boss_image_mime VARCHAR(20),
    ADD COLUMN IF NOT EXISTS boss_image_updated_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'raids_boss_image_check') THEN
        ALTER TABLE raids
            ADD CONSTRAINT raids_boss_image_check CHECK (
                (boss_image IS NULL) = (boss_image_mime IS NULL)
                AND (boss_image IS NULL) = (boss_image_updated_at IS NULL)
                AND (boss_image_mime IS NULL OR boss_image_mime IN ('image/jpeg', 'image/png', 'image/webp'))
                AND (boss_image IS NULL OR octet_length(boss_image) <= 1048576)
            );
    END IF;
END $$;
