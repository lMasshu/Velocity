#!/usr/bin/env bash
# VM2 : archive la configuration propre à VM2 (pas dans git) pour la sauvegarde Borg de VM1.
# Lancer : sudo bash export-config-vm2.sh <utilisateur>   → ~<utilisateur>/vm2-config.tgz (chmod 600)
# Puis la copier sur VM1 (scp -3 depuis le PC) et relancer install-vm1.sh, qui la range dans Borg.
# shortcut: instantané manuel, à refaire après un changement de config sur VM2 (rare).
set -euo pipefail
USER_NAME="${1:?usage: sudo bash export-config-vm2.sh <utilisateur>}"
OUT="$(getent passwd "$USER_NAME" | cut -d: -f6)/vm2-config.tgz"

paths=()
for p in opt/stride-data etc/wireguard etc/ufw etc/ssh/sshd_config.d etc/systemd/system/docker.service.d; do
  [ -e "/$p" ] && paths+=("$p")
done

umask 077
tar czf "$OUT" -C / "${paths[@]}"
chown "$USER_NAME:" "$OUT"
chmod 600 "$OUT"
echo "Archive : $OUT ($(du -h "$OUT" | cut -f1)) — contenu : ${paths[*]}"
