CREATE TABLE IF NOT EXISTS strava_exports (
    activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    athlete_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('queued', 'sending', 'processing', 'published', 'failed', 'unknown')),
    upload_id TEXT,
    strava_activity_id TEXT,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (activity_id, athlete_id)
);

CREATE INDEX IF NOT EXISTS strava_exports_pending_idx
    ON strava_exports (next_attempt_at) WHERE state IN ('queued', 'sending', 'processing');
