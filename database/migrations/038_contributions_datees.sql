-- Date de chaque contribution à un défi collectif : le classement entre amis (#198) totalise
-- les contributions de la semaine. Les lignes antérieures restent sans date (NULL) et ne
-- comptent dans aucune période, plutôt que d'arriver toutes dans la semaine de la migration.
ALTER TABLE raid_contributions ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ;
ALTER TABLE raid_contributions ALTER COLUMN created_at SET DEFAULT now();

CREATE INDEX IF NOT EXISTS raid_contributions_player_created_idx
    ON raid_contributions (player_id, created_at);
