-- Moindre privilège : l'API se connecte avec stride_app, qui ne peut que lire/écrire les données
-- (pas de CREATE/DROP, pas superuser). Les migrations restent faites par stride_admin.
-- Rejouable : relancé à chaque déploiement pour couvrir les nouvelles tables.
SELECT 'CREATE ROLE stride_app LOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'stride_app') \gexec

ALTER ROLE stride_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_password';

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO stride_app;
GRANT USAGE ON SCHEMA public TO stride_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO stride_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO stride_app;
