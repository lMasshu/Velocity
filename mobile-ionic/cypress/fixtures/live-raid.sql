INSERT INTO raids (name, max_health, current_health, location, opens_at)
VALUES ('Défi collectif de recette', 100000, 100000, ST_SetSRID(ST_Point(2.3522, 48.8566), 4326),
        now() - interval '1 hour');
