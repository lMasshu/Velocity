#!/usr/bin/env bash
# VM1 : prépare la supervision lue par Prometheus sur VM2 (idempotent).
# Lancer : sudo bash supervision-vm1.sh
set -euo pipefail

echo "== Docker démarre après le tunnel (collecteurs et métriques RabbitMQ écoutent sur 10.10.0.1)"
install -d -m 755 /etc/systemd/system/docker.service.d
cat > /etc/systemd/system/docker.service.d/after-wg0.conf <<'CONF'
[Unit]
Wants=wg-quick@wg0.service
After=wg-quick@wg0.service
CONF
systemctl daemon-reload

echo "== Pare-feu : collecteurs ouverts à VM2 seulement, sur le tunnel"
ufw allow in on wg0 from 10.10.0.2 to 10.10.0.1 port 9100 proto tcp comment 'supervision node-exporter'
ufw allow in on wg0 from 10.10.0.2 to 10.10.0.1 port 8081 proto tcp comment 'supervision cadvisor'

echo "== Dossier des métriques de sauvegarde"
install -d -m 755 /var/lib/node_exporter/textfile

echo "== Plugin Prometheus de RabbitMQ"
docker exec stride-quest-rabbitmq-1 rabbitmq-plugins list -e -m | grep -x rabbitmq_prometheus \
  || echo "ATTENTION : plugin rabbitmq_prometheus non activé"
