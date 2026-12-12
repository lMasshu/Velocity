#!/usr/bin/env bash
# VM1 : sauvegardes Borg (borgmatic) de la base de VM2 et des fichiers de config hors git.
# Lancer : sudo bash install-vm1.sh [utilisateur]   (idempotent : relançable sans risque)
#  - dépôt chiffré /var/backups/borg, quota 2 Go (Borg refuse d'écrire au-delà : le disque n'est jamais rempli)
#  - chaque nuit à 03:15 : dump PostgreSQL via le tunnel WireGuard, 30 sauvegardes quotidiennes gardées
#  - à la fin : 1re sauvegarde, puis restauration test dans un conteneur jetable SANS réseau (jamais en prod)
set -euo pipefail

ENV=/opt/stride-quest/.env
REPO=/var/backups/borg
CONF_DIR=/etc/borgmatic
PASS_FILE=$CONF_DIR/passphrase
VM2_TGZ=/var/backups/stride/vm2-config.tgz
METRICS=/var/lib/node_exporter/textfile
USER_NAME="${1:-${SUDO_USER:-}}"

echo "== 1. Paquets"
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq borgbackup borgmatic postgresql-client-16 >/dev/null
borg --version; borgmatic --version

echo "== 2. Configuration VM2 (si une archive vient d'être copiée)"
install -d -m 700 /var/backups/stride
if [ -n "$USER_NAME" ] && [ -f "/home/$USER_NAME/vm2-config.tgz" ]; then
  install -m 600 -o root -g root "/home/$USER_NAME/vm2-config.tgz" "$VM2_TGZ"
  rm -f "/home/$USER_NAME/vm2-config.tgz"
  echo "rangée dans $VM2_TGZ"
fi
[ -f "$VM2_TGZ" ] || echo "ATTENTION : pas d'archive de config VM2 (étape à refaire)"

echo "== 3. Phrase de passe et dépôt"
install -d -m 700 "$CONF_DIR"
if [ ! -s "$PASS_FILE" ]; then
  (umask 077; openssl rand -base64 33 | tr -d '\n' > "$PASS_FILE")
  echo "phrase de passe générée dans $PASS_FILE"
fi
export BORG_PASSCOMMAND="cat $PASS_FILE"
if [ ! -f "$REPO/config" ]; then
  install -d -m 700 "$(dirname "$REPO")"
  borg init --encryption=repokey-blake2 --storage-quota=2G "$REPO"
fi

echo "== 4. Configuration borgmatic"
PGPW=$(grep -m1 '^POSTGRES_ADMIN_PASSWORD=' "$ENV" | cut -d= -f2- || true)
DB=$(grep -m1 '^POSTGRES_DB=' "$ENV" | cut -d= -f2- || true)
DBHOST=$(grep -m1 '^DB_HOST=' "$ENV" | cut -d= -f2- || true)
[ -n "$PGPW" ] && [ -n "$DB" ] && [ -n "$DBHOST" ] || { echo "Variables PostgreSQL absentes de $ENV"; exit 1; }
sources=""
for p in "$ENV" /opt/stride-quest/certs /opt/stride-quest/firebase /etc/wireguard /etc/ufw /etc/ssh/sshd_config.d "$VM2_TGZ"; do
  [ -e "$p" ] && sources+="  - $p"$'\n'
done
(umask 077; cat > "$CONF_DIR/config.yaml" <<EOF
# Généré par infrastructure/deploy/backup/install-vm1.sh : ne pas éditer à la main.
source_directories:
${sources}repositories:
  - path: $REPO
    label: local
encryption_passcommand: cat $PASS_FILE
compression: zstd,6
archive_name_format: 'stride-{now:%Y-%m-%dT%H:%M}'
keep_daily: 30
checks:
  - name: repository
    frequency: 1 week
  - name: archives
    frequency: 1 month
postgresql_databases:
  - name: $DB
    hostname: $DBHOST
    username: stride_admin
    password: '$PGPW'
    format: custom
    # Dump non compressé : Borg le compresse et le déduplique d'une nuit à l'autre.
    options: "--compress=0"
# Heure de la dernière sauvegarde réussie, lue par la supervision (node_exporter, VM1).
after_backup:
  - echo "stride_backup_last_success_timestamp_seconds \$(date +%s)" > $METRICS/borg.prom.tmp && mv $METRICS/borg.prom.tmp $METRICS/borg.prom
EOF
)
borgmatic config validate

echo "== 5. Planification (sauvegarde 03:15 chaque nuit, test de restauration le 1er du mois)"
install -d -m 755 "$METRICS"
install -m 700 "$(dirname "$0")/restore-test.sh" /usr/local/sbin/stride-restore-test
systemctl disable --now borgmatic.timer >/dev/null 2>&1 || true
cat > /etc/cron.d/stride-borgmatic <<'EOF'
# Sauvegarde Borg de Stride Quest (voir docs/deploiement.md, « Sauvegardes »)
15 3 * * * root borgmatic --verbosity -2 --syslog-verbosity 1
30 4 1 * * root /usr/local/sbin/stride-restore-test 2>&1 | logger -t stride-restore-test
EOF
chmod 644 /etc/cron.d/stride-borgmatic

echo "== 6. Première sauvegarde"
borgmatic --verbosity 0 --stats
borg list --short "$REPO" | tail -3
borg info "$REPO" | grep -E 'All archives|Unique chunks' || true
du -sh "$REPO"

echo "== 7. Restauration test (conteneur jetable, sans réseau)"
/usr/local/sbin/stride-restore-test
echo "== OK : sauvegardes installées et restauration vérifiée"
