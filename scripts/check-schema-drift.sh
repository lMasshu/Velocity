#!/bin/sh
# Vérifie que database/init.sql et database/migrations/ décrivent le même schéma.
# Crée deux bases jetables dans un conteneur PostGIS :
#   - drift_init : init.sql seul (base neuve) ;
#   - drift_mig  : init.sql puis toutes les migrations, comme migrate.sh au déploiement.
# Échoue si une migration ne se rejoue pas ou si les deux schémas diffèrent.
# Usage : scripts/check-schema-drift.sh <conteneur> [utilisateur]
set -eu
CONTAINER="$1"
PG_USER="${2:-stride}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PSQL="docker exec -i -e PGOPTIONS=-cclient_min_messages=warning $CONTAINER psql -v ON_ERROR_STOP=1 -q -U $PG_USER"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"; $PSQL -d postgres -c "DROP DATABASE IF EXISTS drift_init" -c "DROP DATABASE IF EXISTS drift_mig" >/dev/null 2>&1 || true' EXIT

$PSQL -d postgres -c "DROP DATABASE IF EXISTS drift_init" -c "DROP DATABASE IF EXISTS drift_mig" \
  -c "CREATE DATABASE drift_init" -c "CREATE DATABASE drift_mig"

$PSQL -d drift_init < "$ROOT/database/init.sql"
$PSQL -d drift_mig < "$ROOT/database/init.sql"
for f in "$ROOT"/database/migrations/*.sql; do
  echo "→ $(basename "$f")"
  $PSQL -d drift_mig < "$f"
done

docker exec "$CONTAINER" pg_dump -s -U "$PG_USER" drift_init > "$TMP/init.sql"
docker exec "$CONTAINER" pg_dump -s -U "$PG_USER" drift_mig > "$TMP/mig.sql"
if ! diff -u "$TMP/init.sql" "$TMP/mig.sql"; then
  echo "✘ init.sql et les migrations ont divergé (voir le diff ci-dessus)." >&2
  exit 1
fi
echo "✔ init.sql et les migrations décrivent le même schéma"
