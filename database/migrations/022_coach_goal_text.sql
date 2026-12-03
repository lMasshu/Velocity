-- Objectif du Maître de Guilde en texte libre, avec une date de course facultative.
-- Remplace la liste fermée `coach_goal`. Rejouable.
ALTER TABLE players
    ADD COLUMN IF NOT EXISTS coach_goal_text VARCHAR(200),
    ADD COLUMN IF NOT EXISTS coach_race_date DATE;

-- Reprend l'objectif choisi dans l'ancienne liste, puis la supprime. La migration 002,
-- rejouée à chaque déploiement, recrée la colonne avec la valeur 'casual' : rien n'est alors
-- recopié et un objectif saisi ou effacé depuis n'est jamais écrasé.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'players' AND column_name = 'coach_goal'
    ) THEN
        UPDATE players SET coach_goal_text = CASE coach_goal
            WHEN 'active' THEN 'Garder la forme avec 2 à 3 sorties par semaine'
            WHEN '5k' THEN 'Courir 5 km sans m''arrêter'
            WHEN '10k' THEN 'Courir un 10 km'
            WHEN 'half-marathon' THEN 'Courir un semi-marathon'
            WHEN 'marathon' THEN 'Courir un marathon'
        END
        WHERE coach_goal_text IS NULL AND coach_goal <> 'casual';
        ALTER TABLE players DROP COLUMN coach_goal;
    END IF;
END $$;

-- Bilans : objectif au moment du bilan et conseils calculés par le serveur. Les bilans
-- existants n'en ont pas : ils sont recalculés à la prochaine consultation.
ALTER TABLE coach_weekly_reports
    ADD COLUMN IF NOT EXISTS goal JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS advice JSONB NOT NULL DEFAULT '{}'::jsonb;
