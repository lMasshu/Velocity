INSERT INTO raids (name, max_health, current_health, location, opens_at)
VALUES ('Raid de recette', 100000, 100000, ST_SetSRID(ST_Point(2.2958, 49.8941), 4326),
        now() - interval '1 hour');
