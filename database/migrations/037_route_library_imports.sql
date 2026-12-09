-- Parcours importés d'OpenStreetMap (licence ODbL) : itinéraires balisés qui n'ont
-- encore été faits par personne. Un parcours communautaire n'a ni nom ni référence
-- d'import et reste publié à partir de 3 personnes différentes.
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE library_routes ADD COLUMN IF NOT EXISTS import_ref TEXT;

-- Référence d'import (`osm:relation/123`) : rend le réimport d'une même source sans effet.
-- NULL pour les parcours communautaires, plusieurs NULL autorisés.
CREATE UNIQUE INDEX IF NOT EXISTS library_routes_import_ref_uniq ON library_routes (import_ref);
