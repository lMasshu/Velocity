#!/usr/bin/env bash
# VM1 : restaure la dernière sauvegarde Borg dans un conteneur PostGIS jetable SANS réseau,
# puis compare joueurs et sorties avec la production. Jamais d'écriture sur la vraie base.
# Installé par install-vm1.sh en /usr/local/sbin/stride-restore-test, lancé le 1er de chaque mois.
# En cas de succès, publie l'heure du test pour la supervision (node_exporter, fichier texte).
set -euo pipefail
ENV=/opt/stride-quest/.env
REPO=/var/backups/borg
METRICS=/var/lib/node_exporter/textfile
export BORG_PASSCOMMAND="cat /etc/borgmatic/passphrase"
PGPW=$(grep -m1 '^POSTGRES_ADMIN_PASSWORD=' "$ENV" | cut -d= -f2- || true)
DB=$(grep -m1 '^POSTGRES_DB=' "$ENV" | cut -d= -f2- || true)
DBHOST=$(grep -m1 '^DB_HOST=' "$ENV" | cut -d= -f2- || true)

LAST=$(borg list --short --last 1 "$REPO")
TMP=$(mktemp -d); trap 'rm -rf "$TMP"; docker rm -f stride-restore-test >/dev/null 2>&1 || true' EXIT
(cd "$TMP" && borg extract "$REPO::$LAST" "root/.borgmatic/postgresql_databases/$DBHOST/$DB")
DUMP="$TMP/root/.borgmatic/postgresql_databases/$DBHOST/$DB"
echo "archive $LAST, dump extrait : $(du -h "$DUMP" | cut -f1)"
docker run -d --rm --name stride-restore-test --network none \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" postgis/postgis:16-3.4 >/dev/null
for _ in $(seq 1 60); do
  docker logs stride-restore-test 2>&1 | grep -q 'PostgreSQL init process complete' \
    && docker exec stride-restore-test pg_isready -q -U postgres && break
  sleep 2
done
docker cp -q "$DUMP" stride-restore-test:/tmp/dump
docker exec stride-restore-test createdb -U postgres -T template0 restore_test
docker exec stride-restore-test pg_restore -U postgres -d restore_test --no-owner --no-privileges --exit-on-error /tmp/dump
q="SELECT (SELECT count(*) FROM players) || ' joueurs, ' || (SELECT count(*) FROM activities) || ' sorties'"
echo "restauré : $(docker exec stride-restore-test psql -U postgres -d restore_test -Atc "$q")"
echo "en prod  : $(PGPASSWORD="$PGPW" psql -h "$DBHOST" -U stride_admin -d "$DB" -Atc "$q")"
install -d -m 755 "$METRICS"
echo "stride_backup_restore_test_timestamp_seconds $(date +%s)" > "$METRICS/restore.prom.tmp"
mv "$METRICS/restore.prom.tmp" "$METRICS/restore.prom"
echo "OK : restauration vérifiée"
