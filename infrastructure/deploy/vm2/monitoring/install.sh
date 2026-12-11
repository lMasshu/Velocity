#!/usr/bin/env bash
# VM2 : installe ou met à jour la supervision dans /opt/stride-monitoring (idempotent).
# Lancer depuis une copie de ce dossier : sudo bash install.sh
# Prérequis à la 1re installation : blackbox/ca.crt (certificat public de la CA du projet).
# La 1re fois, demande l'URL du webhook Discord (saisie masquée) et génère le mot de passe Grafana.
set -euo pipefail
SRC=$(cd "$(dirname "$0")" && pwd)
DEST=/opt/stride-monitoring
install -d -m 750 "$DEST"

echo "== 1. Fichiers de configuration"
[ -s "$SRC/blackbox/ca.crt" ] || [ -s "$DEST/blackbox/ca.crt" ] || { echo "blackbox/ca.crt manquant"; exit 1; }
if [ "$SRC" != "$DEST" ]; then
  cp -r "$SRC/compose.yml" "$SRC/prometheus" "$SRC/alertmanager" "$SRC/blackbox" "$SRC/grafana" "$DEST/"
fi
find "$DEST/compose.yml" "$DEST/prometheus" "$DEST/alertmanager" "$DEST/blackbox" "$DEST/grafana" \
  -type d -exec chmod 755 {} + -o -type f -exec chmod 644 {} +

echo "== 2. Secrets"
if [ ! -s "$DEST/.env" ]; then
  (umask 077; echo "GRAFANA_ADMIN_PASSWORD=$(openssl rand -hex 16)" > "$DEST/.env")
  echo "mot de passe Grafana généré dans $DEST/.env"
fi
install -d -m 750 -o root -g 65534 "$DEST/secrets"
if [ ! -s "$DEST/secrets/discord_webhook" ]; then
  read -rsp "URL du webhook Discord (saisie masquée) : " URL; echo
  [[ "$URL" =~ ^https://(discord\.com|discordapp\.com)/api/webhooks/[0-9]+/[A-Za-z0-9_-]+$ ]] \
    || { echo "URL de webhook invalide : rien n'est enregistré"; exit 1; }
  (umask 077; printf '%s' "$URL" > "$DEST/secrets/discord_webhook")
  unset URL
fi
chown root:65534 "$DEST/secrets/discord_webhook"; chmod 440 "$DEST/secrets/discord_webhook"

echo "== 3. Vérification des configurations"
docker run --rm -v "$DEST/prometheus:/p:ro" --entrypoint promtool prom/prometheus:v3.17.0 check config /p/prometheus.yml
docker run --rm -v "$DEST/alertmanager:/a:ro" --entrypoint amtool prom/alertmanager:v0.35.1 check-config /a/alertmanager.yml

echo "== 4. Démarrage"
docker compose -f "$DEST/compose.yml" --env-file "$DEST/.env" up -d --remove-orphans
for _ in $(seq 1 30); do curl -fs http://127.0.0.1:9090/-/ready >/dev/null && break; sleep 2; done
# Rechargement si seule la config a changé (les conteneurs déjà démarrés ne la relisent pas).
curl -fs -X POST http://127.0.0.1:9090/-/reload || docker compose -f "$DEST/compose.yml" restart prometheus
curl -fs -X POST http://127.0.0.1:9093/-/reload >/dev/null || true

echo "== 5. Cibles (attendre ~1 min après un premier démarrage)"
sleep 40
curl -s http://127.0.0.1:9090/api/v1/targets | python3 -c 'import json, sys
for t in json.load(sys.stdin)["data"]["activeTargets"]:
    l = t["labels"]
    print("  %-7s %-12s %-4s %s %s" % (t["health"], l["job"], l.get("vm", ""), t["scrapeUrl"].split("?")[0], t["lastError"]))'

echo "== 6. Alerte de test vers Discord (arrive dans ~30 s)"
END=$(date -u -d '+5 min' +%Y-%m-%dT%H:%M:%SZ)
curl -fs -X POST http://127.0.0.1:9093/api/v2/alerts -H 'Content-Type: application/json' \
  -d "[{\"labels\":{\"alertname\":\"TestSupervision\",\"vm\":\"vm2\"},\"annotations\":{\"summary\":\"Test : la supervision de Stride Quest est en place\"},\"endsAt\":\"$END\"}]" \
  && echo "envoyée"

echo "== 7. Mémoire"
docker stats --no-stream --format '  {{.Name}}: {{.MemUsage}}' | grep stride-monitoring
