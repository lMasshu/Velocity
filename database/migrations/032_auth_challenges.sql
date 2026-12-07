CREATE TABLE IF NOT EXISTS auth_challenges (
    id UUID PRIMARY KEY,
    nonce TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('google-login', 'google-link', 'passkey-login', 'passkey-registration')),
    player_id UUID REFERENCES players(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    CHECK ((kind IN ('google-link', 'passkey-registration')) = (player_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS auth_challenges_expiry_idx ON auth_challenges(expires_at);
