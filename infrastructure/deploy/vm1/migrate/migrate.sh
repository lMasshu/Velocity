#!/bin/sh
# Applique le schéma puis les migrations (tous rejouables : IF NOT EXISTS), puis met à jour le rôle applicatif.
# Lancé à chaque déploiement par : docker compose ... run --rm migrate
set -eu
PSQL="psql -v ON_ERROR_STOP=1 -q"

echo "→ Attente de PostgreSQL ($PGHOST)…"
for i in $(seq 1 30); do pg_isready -q && break; sleep 2; done
pg_isready

echo "→ init.sql"
$PSQL -f /database/init.sql
for f in /database/migrations/*.sql; do
  echo "→ $(basename "$f")"
  $PSQL -f "$f"
done

echo "→ rôle stride_app (droits lecture/écriture uniquement)"
$PSQL -v app_password="$APP_DB_PASSWORD" -v db="$PGDATABASE" -f /migrate/app_role.sql
echo "✔ Base à jour"
