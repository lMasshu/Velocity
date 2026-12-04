-- Rayon de confidentialité d'une sortie : la carte vue par les amis masque le départ et
-- l'arrivée dans ce rayon (0 = rien de masqué). L'API ne propose que 0, 100, 200, 500 et
-- 1000 m ; la base borne la valeur. Rejouable ; les sorties existantes prennent 200 m.
ALTER TABLE activities
    ADD COLUMN IF NOT EXISTS privacy_radius_meters SMALLINT NOT NULL DEFAULT 200;
ALTER TABLE activities
    DROP CONSTRAINT IF EXISTS activities_privacy_radius_meters_check,
    ADD CONSTRAINT activities_privacy_radius_meters_check
        CHECK (privacy_radius_meters BETWEEN 0 AND 1000);
