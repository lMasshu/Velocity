CREATE TABLE IF NOT EXISTS strava_oauth_states (
    player_id UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    state_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS strava_connections (
    player_id UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    athlete_id TEXT NOT NULL UNIQUE,
    credentials TEXT NOT NULL
);
