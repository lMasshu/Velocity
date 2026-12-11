-- Parcours publiés par leur auteur (#203, étape 3 de #120) : un joueur publie une de ses
-- sorties GPS dans la bibliothèque, sous un nom, sans attendre trois personnes.
-- Le tracé public est masqué comme celui d'un parcours communautaire (`founder_id`, rayon de
-- l'auteur, 200 m au moins). Aucune sortie ne s'y rattache : ses compteurs restent à zéro.
-- `publisher_id` désigne l'auteur, jamais renvoyé aux autres joueurs : il sert au retrait et
-- disparaît avec son compte (ON DELETE CASCADE supprime alors ses parcours publiés).
-- Rejouable sans risque.
-- docker exec -i stride_quest_postgres psql -U stride -d stride_quest < database/migrations/040_parcours_publies.sql

ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS publisher_id UUID REFERENCES players(id) ON DELETE CASCADE;
-- Sortie publiée : une seule publication par sortie.
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS published_activity_id UUID REFERENCES activities(id) ON DELETE SET NULL;
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'library_routes_published_check') THEN
    ALTER TABLE library_routes ADD CONSTRAINT library_routes_published_check
      CHECK (publisher_id IS NULL OR (name IS NOT NULL AND published_at IS NOT NULL));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS library_routes_published_activity_uniq ON library_routes (published_activity_id);
CREATE INDEX IF NOT EXISTS library_routes_publisher_idx ON library_routes (publisher_id);
CREATE INDEX IF NOT EXISTS library_routes_published_at_idx
    ON library_routes (published_at DESC) WHERE publisher_id IS NOT NULL;

-- Le retrait d'un parcours par l'administration est inscrit au journal d'audit.
ALTER TABLE admin_audit_logs DROP CONSTRAINT IF EXISTS admin_audit_logs_target_type_check;
ALTER TABLE admin_audit_logs ADD CONSTRAINT admin_audit_logs_target_type_check
    CHECK (target_type IN ('player', 'report', 'activity', 'raid', 'route'));
