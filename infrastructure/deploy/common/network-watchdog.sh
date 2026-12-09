#!/bin/sh
# Relance la configuration réseau quand systemd-networkd a abandonné l'interface.
# Incident du 7/12 : après un gel mémoire, networkd a laissé ens18 en « failed » sans
# renouveler le bail DHCP ; l'adresse a expiré et VM1 est restée 28 h hors ligne.
# Lancé toutes les 2 min par network-watchdog.timer. Installation : docs/deploiement.md (Phase 9).
set -u
IF="${1:-ens18}"
ip link show "$IF" >/dev/null 2>&1 || exit 0

setup=$(networkctl list "$IF" --no-legend --no-pager 2>/dev/null | awk '{print $5}')
addr=$(ip -4 -o addr show dev "$IF" scope global)

if [ "$setup" = failed ] || [ -z "$addr" ]; then
  logger -t network-watchdog "$IF : état=${setup:-inconnu}, adresse IPv4=${addr:+présente}${addr:-absente} -> networkctl reconfigure"
  networkctl reconfigure "$IF"
fi
