-- Bibliothèque de parcours : tracés suivis par plusieurs sorties du même sport.
-- Publiés à partir de 3 personnes différentes ; aucun joueur n'y est nommé.
CREATE TABLE IF NOT EXISTS library_routes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    activity_type VARCHAR(20) NOT NULL CHECK (activity_type IN ('walk', 'run', 'trail', 'bike', 'mtb', 'hike', 'cross-country-ski')),
    -- Tracé simplifié de la première sortie qui a créé le parcours
    track GEOMETRY(LineString, 4326) NOT NULL,
    start_point GEOGRAPHY(Point, 4326) NOT NULL,
    end_point GEOGRAPHY(Point, 4326) NOT NULL,
    is_loop BOOLEAN NOT NULL,
    -- Médianes et compteurs des sorties rattachées, recalculés à chaque rattachement
    distance_meters INTEGER NOT NULL DEFAULT 0 CHECK (distance_meters >= 0),
    elevation_gain_meters INTEGER NOT NULL DEFAULT 0 CHECK (elevation_gain_meters >= 0),
    median_duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (median_duration_seconds >= 0),
    player_count INTEGER NOT NULL DEFAULT 0 CHECK (player_count >= 0),
    completion_count INTEGER NOT NULL DEFAULT 0 CHECK (completion_count >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS library_routes_start_gist_idx ON library_routes USING GIST (start_point);
CREATE INDEX IF NOT EXISTS library_routes_end_gist_idx ON library_routes USING GIST (end_point);

-- Une sortie appartient au plus à un parcours
CREATE TABLE IF NOT EXISTS library_route_completions (
    activity_id UUID PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
    route_id UUID NOT NULL REFERENCES library_routes(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS library_route_completions_route_idx ON library_route_completions (route_id);
