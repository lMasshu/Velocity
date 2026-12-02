-- XP au temps actif : chaque sortie garde l'XP créditée et les minutes qui l'ont produite.
-- xp_minutes sert à compter les jours actifs de la semaine ;
-- xp_weekly_bonus marque la sortie qui a déclenché le bonus de régularité.
-- Rejouable : le déploiement relance toutes les migrations à chaque mise à jour.

-- Colonnes d'abord nullables : NULL repère les sorties antérieures à cette migration.
ALTER TABLE activities
    ADD COLUMN IF NOT EXISTS xp_earned INTEGER CHECK (xp_earned >= 0),
    ADD COLUMN IF NOT EXISTS xp_minutes NUMERIC(8, 2) CHECK (xp_minutes >= 0),
    ADD COLUMN IF NOT EXISTS xp_weekly_bonus BOOLEAN NOT NULL DEFAULT FALSE;

-- Sorties antérieures, une seule fois : XP réellement créditée par l'ancien barème
-- (1 XP par 10 m + 2 XP par mètre de D+, plafonné à 10 000 m), minutes = durée active.
-- L'XP totale des joueurs ne change pas.
UPDATE activities
   SET xp_earned = FLOOR(distance_meters / 10.0)
                 + FLOOR(LEAST(GREATEST(elevation_gain_meters, 0), 10000) * 2),
       xp_minutes = ROUND(duration_seconds / 60.0, 2)
 WHERE xp_earned IS NULL;

ALTER TABLE activities
    ALTER COLUMN xp_earned SET DEFAULT 0,
    ALTER COLUMN xp_earned SET NOT NULL,
    ALTER COLUMN xp_minutes SET DEFAULT 0,
    ALTER COLUMN xp_minutes SET NOT NULL;
