-- Points d'équipe des duels et classement général des équipes (#199). Rejouable.

-- Sortie produite par le simulateur GPS de l'appli (au moins un échantillon `simulation`) :
-- elle ne compte pas dans les duels. Fixée à l'enregistrement par l'API.
-- Les sorties déjà enregistrées ne sont relues qu'à l'ajout de la colonne, pas à chaque
-- déploiement.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'activities'
           AND column_name = 'is_simulated'
    ) THEN
        ALTER TABLE activities ADD COLUMN is_simulated BOOLEAN NOT NULL DEFAULT FALSE;
        UPDATE activities
           SET is_simulated = TRUE
         WHERE recording IS NOT NULL
           AND jsonb_path_exists(recording, '$.samples[*] ? (@.source == "simulation")');
    END IF;
END $$;

-- Duel qui rapporte des points d'équipe à sa clôture : posé à son départ. Les duels démarrés
-- avant cette migration n'en rapportent aucun (pas de rattrapage).
ALTER TABLE duels ADD COLUMN IF NOT EXISTS awards_points BOOLEAN NOT NULL DEFAULT FALSE;

-- Points gagnés par chaque côté d'un duel clos. Le total d'une équipe est la somme de ses
-- lignes : la clôture d'un duel n'écrit jamais dans `teams` (ordre des verrous).
CREATE TABLE IF NOT EXISTS team_duel_points (
    duel_id UUID NOT NULL REFERENCES duels(id) ON DELETE CASCADE,
    -- Sans clé étrangère vers `teams` : sa vérification verrouillerait la ligne de l'équipe
    -- (FOR KEY SHARE) pendant la clôture, après les duels, à rebours de l'ordre des verrous.
    -- L'équipe est déjà garantie par le duel.
    team_id UUID NOT NULL,
    side VARCHAR(10) NOT NULL CHECK (side IN ('challenger', 'challenged')),
    points INTEGER NOT NULL CHECK (points >= 0),
    awarded_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (duel_id, side)
);
CREATE INDEX IF NOT EXISTS team_duel_points_team_idx ON team_duel_points (team_id, awarded_at);
