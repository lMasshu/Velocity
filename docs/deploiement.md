# Déploiement de Stride Quest sur les VMs de l'IUT

Guide du pôle réseau : chaque commande est tapée à la main, phase par phase, avec sa vérification.
Fichiers utilisés : `infrastructure/deploy/` et `.github/workflows/deploy.yml`.

- 💻 **PC** = PowerShell sur ton Windows, dans le dossier du repo (`D:\Stride quest`)
- 🟦 **VM1** = `ssh vm1` · 🟩 **VM2** = `ssh vm2`
- Les mots de passe (`sudo`, `passwd`, phrase de passe) se tapent **uniquement dans le terminal**.

## Architecture déployée

```
 Téléphones / PC (réseau ou VPN IUT)
        │ HTTPS 443 / WSS (CA maison)
        ▼
┌──────────── VM1 10.1.136.55 (exposée : 22, 80→443, 443, 8443) ──────────────┐
│  nginx ──/api/*──► api:3000 ──AMQP──► rabbitmq:5672 ◄── workers            │
│    │   ──/ws/*───► ws:3001                                                   │
│    ├── / (front web Ionic)        rabbitmq admin : 127.0.0.1:15672 (tunnel)  │
│    └── :8443 ────► admin-dashboard:8080 (panel d'administration PHP)         │
│  réseau Docker interne « backend » : aucun autre port publié                 │
└──────────────────────────────┬──────────────────────────────────────────────┘
                     WireGuard  │ 10.10.0.1 ⇄ 10.10.0.2 (UDP 51820, chiffré)
┌──────────────── VM2 10.1.136.70 (privée) ───────────────────────────────────┐
│  postgres/postgis :5432 et redis :6379 écoutent UNIQUEMENT sur 10.10.0.2     │
│  UFW : 5432/6379 acceptés seulement sur wg0 depuis 10.10.0.1                 │
└──────────────────────────────────────────────────────────────────────────────┘
```

| Flux | Port | Autorisé depuis |
|---|---|---|
| HTTPS / WSS | 443/tcp VM1 | réseau IUT |
| HTTP (redirection) | 80/tcp VM1 | réseau IUT |
| SSH | 22/tcp VM1 | réseau IUT |
| SSH | 22/tcp VM2 | VM1 uniquement (rebond) |
| WireGuard | 51820/udp VM2 | 10.1.136.55 uniquement |
| PostgreSQL / Redis | 5432, 6379 VM2 | tunnel wg0, 10.10.0.1 uniquement |
| RabbitMQ admin | 15672 VM1 | 127.0.0.1 → tunnel SSH |
| Panel d'administration (HTTPS) | 8443/tcp VM1 | réseau IUT (connexion réservée aux comptes admin) |

**Pourquoi ce n'est pas contourné par Docker** : Docker écrit ses propres règles iptables pour
les ports publiés, sans passer par UFW. Ici :
- VM1 ne publie que 80, 443 et 8443 (voulus publics, tous servis par Nginx) ainsi que 15672 sur 127.0.0.1 (injoignable de l'extérieur) ;
- Nginx renvoie `404` sur `/api/admin/*` : seul le conteneur `admin-dashboard` y accède sur le réseau interne `backend` ;
- Pour promouvoir le premier compte administrateur sur VM2 : `UPDATE players SET role = 'admin' WHERE email = 'admin@exemple.fr';` ;
- VM2 ne publie **aucun** port : Postgres et Redis tournent en `network_mode: host` et n'écoutent
  que sur 10.10.0.2, donc c'est bien UFW qui filtre.

---

## Phase 1 — Accès SSH par clé

**1.1 💻 Créer la clé** (choisis une phrase de passe) :
```powershell
ssh-keygen -t ed25519 -a 100 -f $HOME\.ssh\id_ed25519_iut -C "stride-quest-reseau"
```

**1.2 💻 Première connexion + vérification de l'empreinte**
```powershell
ssh millan.le.du@10.1.136.55
```
Le message affiche `ED25519 key fingerprint is SHA256:…`. **Compare-la avec celle fournie par
l'équipe pédagogique** : réponds `yes` seulement si elle est identique. Pareil pour `10.1.136.70`.

**1.3 🟦🟩 Changer le mot de passe initial** (une fois connecté sur chaque VM) : `passwd`

**1.4 💻 Installer la clé publique sur chaque VM**
```powershell
Get-Content $HOME\.ssh\id_ed25519_iut.pub | ssh millan.le.du@10.1.136.55 "umask 077; mkdir -p ~/.ssh; cat >> ~/.ssh/authorized_keys"
```
```powershell
Get-Content $HOME\.ssh\id_ed25519_iut.pub | ssh millan.le.du@10.1.136.70 "umask 077; mkdir -p ~/.ssh; cat >> ~/.ssh/authorized_keys"
```

**1.5 💻 Alias (sur le PC uniquement, rien à faire sur les VMs)** : ouvre `notepad $HOME\.ssh\config`
et colle le contenu de `infrastructure/deploy/ssh/config.example`. Chaque VM a deux noms :
`sae-vm1` (explicite) et `vm1` (court, utilisé dans ce guide). Vérifie :
```powershell
ssh sae-vm1 hostname
```
```powershell
ssh sae-vm2 hostname
```
✅ Les noms des VMs s'affichent sans mot de passe de compte (seulement la phrase de passe de la clé).

**1.6 Fluent Terminal** : Paramètres → Profils → Nouveau profil
- Nom `VM1 SAE`, Emplacement `C:\Windows\System32\OpenSSH\ssh.exe`, Arguments `sae-vm1`
- Nom `VM2 SAE`, même emplacement, Arguments `sae-vm2`

> La désactivation de l'authentification par mot de passe se fait en **phase 9**, une fois tout validé
> (pour ne jamais se retrouver enfermé dehors).

---

## Phase 2 — Base système (VM1 puis VM2)

**2.1 🟦🟩 Mises à jour, ressources, accès Internet sortant**
```bash
sudo apt update && sudo apt full-upgrade -y
nproc; free -h; df -h /
curl -sSI https://download.docker.com | head -1
curl -sSI https://github.com | head -1
ip route
```
✅ Les deux `curl` répondent `HTTP/... 200` (ou 30x). Sinon : proxy IUT à configurer, on s'arrête là.
⚠️ Note la plage de ton VPN IUT (`ipconfig` sur le PC) : si elle est dans `172.17.0.0/16`–`172.31.0.0/16`,
préviens-moi (conflit avec les réseaux Docker, à changer dans `daemon.json`).

**2.2 🟦🟩 Docker Engine (dépôt officiel Docker)**
```bash
sudo apt install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

**2.3 Rotation des logs Docker** — 💻 :
```powershell
scp infrastructure\deploy\common\daemon.json vm1:/tmp/
```
```powershell
scp infrastructure\deploy\common\daemon.json vm2:/tmp/
```
🟦🟩 :
```bash
sudo install -m 644 /tmp/daemon.json /etc/docker/daemon.json
sudo systemctl restart docker
sudo docker run --rm hello-world
```
✅ « Hello from Docker! »

**2.4 🟦 Pare-feu VM1**
```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 8443/tcp comment 'panel admin (HTTPS)'
sudo ufw enable
sudo ufw status verbose
```

**2.5 🟩 Pare-feu VM2**
```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp comment 'temporaire - restreint en phase 9'
sudo ufw allow from 10.1.136.55 to any port 51820 proto udp comment 'WireGuard depuis VM1'
sudo ufw allow in on wg0 from 10.10.0.1 to 10.10.0.2 port 5432 proto tcp comment 'PostgreSQL via tunnel'
sudo ufw allow in on wg0 from 10.10.0.1 to 10.10.0.2 port 6379 proto tcp comment 'Redis via tunnel'
sudo ufw enable
sudo ufw status verbose
```
✅ Ta session SSH reste ouverte (le 22 est autorisé avant `enable`).

---

## Phase 3 — Tunnel WireGuard VM1 ⇄ VM2

**3.1 🟦🟩 Installation et clés** (sur chaque VM) :
```bash
sudo apt install -y wireguard
sudo sh -c 'umask 077; wg genkey | tee /etc/wireguard/private.key | wg pubkey > /etc/wireguard/public.key'
sudo cat /etc/wireguard/public.key
```
Note les deux **clés publiques** (elles ne sont pas secrètes). Les clés privées ne sont jamais affichées.

**3.2 💻 Copier les modèles**
```powershell
scp infrastructure\deploy\wireguard\wg0.vm1.conf.example vm1:/tmp/wg0.conf
```
```powershell
scp infrastructure\deploy\wireguard\wg0.vm2.conf.example vm2:/tmp/wg0.conf
```

**3.3 🟩 VM2 d'abord** (c'est elle qui écoute) — remplace `CLE_PUB_VM1` par la clé publique de VM1 :
```bash
sudo install -m 600 /tmp/wg0.conf /etc/wireguard/wg0.conf
sudo sed -i "s|<CLE_PRIVEE_VM2>|$(sudo cat /etc/wireguard/private.key)|" /etc/wireguard/wg0.conf
sudo sed -i "s|<CLE_PUBLIQUE_VM1>|CLE_PUB_VM1|" /etc/wireguard/wg0.conf
sudo systemctl enable --now wg-quick@wg0
sudo wg show
```

**3.4 🟦 VM1** — remplace `CLE_PUB_VM2` :
```bash
sudo install -m 600 /tmp/wg0.conf /etc/wireguard/wg0.conf
sudo sed -i "s|<CLE_PRIVEE_VM1>|$(sudo cat /etc/wireguard/private.key)|" /etc/wireguard/wg0.conf
sudo sed -i "s|<CLE_PUBLIQUE_VM2>|CLE_PUB_VM2|" /etc/wireguard/wg0.conf
sudo systemctl enable --now wg-quick@wg0
ping -c 3 10.10.0.2
sudo wg show
```
✅ Le ping répond et `wg show` affiche un `latest handshake`.

**3.5 🟩 Docker démarre après le tunnel** — 💻 :
```powershell
scp infrastructure\deploy\vm2\docker-after-wg0.conf vm2:/tmp/
```
🟩 :
```bash
sudo install -D -m 644 /tmp/docker-after-wg0.conf /etc/systemd/system/docker.service.d/after-wg0.conf
sudo systemctl daemon-reload
systemctl show docker -p After | tr ' ' '\n' | grep wg
```

---

## Phase 4 — VM2 : PostgreSQL/PostGIS et Redis

💻 :
```powershell
scp infrastructure\deploy\vm2\compose.yml vm2:/tmp/
```
🟩 :
```bash
sudo install -d -m 750 /opt/stride-data
sudo install -m 644 /tmp/compose.yml /opt/stride-data/compose.yml
sudo sh -c 'umask 077; printf "POSTGRES_ADMIN_PASSWORD=%s\nREDIS_PASSWORD=%s\n" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > /opt/stride-data/.env'
sudo ls -l /opt/stride-data/.env
sudo docker compose -f /opt/stride-data/compose.yml up -d
sudo docker compose -f /opt/stride-data/compose.yml ps
sudo ss -tlnp | grep -E ':5432|:6379'
```
✅ `.env` en `-rw------- root root` ; les deux conteneurs `healthy` ; `ss` montre **uniquement**
`10.10.0.2:5432` et `10.10.0.2:6379` (jamais `0.0.0.0`).

🟦 Test depuis VM1 à travers le tunnel :
```bash
nc -zv 10.10.0.2 5432 && nc -zv 10.10.0.2 6379
```
💻 Test depuis ton PC (doit **échouer**) :
```powershell
Test-NetConnection 10.1.136.70 -Port 5432
```

---

## Phase 5 — Certificat HTTPS (CA maison) — sur ton PC

Ouvre **Git Bash** (il contient `openssl`) :
```bash
mkdir -p ~/stride-pki && cd ~/stride-pki
P="/d/Stride quest/infrastructure/deploy/pki"
# CA : clé protégée par une phrase de passe (demandée), valable ~2 ans
openssl req -x509 -new -config "$P/ca.cnf" -newkey ec -pkeyopt ec_paramgen_curve:P-256 -keyout ca.key -out ca.crt -days 825
# Certificat serveur pour l'IP 10.1.136.55 (397 jours : maximum accepté par iOS/Chrome)
openssl req -new -config "$P/server.cnf" -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -keyout server.key -out server.csr
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 397 -sha256 -extfile "$P/server.cnf" -extensions v3_server -out server.crt
openssl verify -CAfile ca.crt server.crt
```
✅ `server.crt: OK`. `ca.key` **reste sur ton PC** (hors du repo) : c'est elle qui signe, ne la partage jamais.
`ca.crt` est public : c'est lui que l'équipe installe.

---

## Phase 6 — VM1 : utilisateur deploy, secrets, premier déploiement manuel

**6.1 🟦 Utilisateur dédié** (pas de sudo, pas de mot de passe, membre de `docker`)
```bash
sudo useradd --create-home --shell /bin/bash deploy
sudo passwd -l deploy
sudo usermod -aG docker deploy
sudo install -d -o deploy -g deploy -m 750 /opt/stride-quest /opt/stride-quest/certs
```
> ⚠️ À dire en soutenance : être dans le groupe `docker` revient à être root sur la machine.
> `deploy` n'a ni sudo ni mot de passe, on ne peut pas s'y connecter en SSH, et seul le runner GitHub l'utilise.

**6.2 Certificats** — 💻 (Git Bash, dans `~/stride-pki`) :
```bash
scp server.crt server.key ca.crt vm1:/tmp/
```
🟦 :
```bash
sudo install -o deploy -g deploy -m 644 /tmp/server.crt /tmp/ca.crt /opt/stride-quest/certs/
sudo install -o deploy -g deploy -m 600 /tmp/server.key /opt/stride-quest/certs/
rm /tmp/server.key /tmp/server.crt /tmp/ca.crt
```

**6.3 Secrets VM1** — 💻 :
```powershell
scp infrastructure\deploy\vm1\.env.example vm1:/tmp/vm1.env
```
🟦 :
```bash
sudo install -o deploy -g deploy -m 600 /tmp/vm1.env /opt/stride-quest/.env
sudo sed -i -e "s|^APP_DB_PASSWORD=.*|APP_DB_PASSWORD=$(openssl rand -hex 32)|" \
            -e "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -hex 32)|" \
            -e "s|^RABBITMQ_PASSWORD=.*|RABBITMQ_PASSWORD=$(openssl rand -hex 32)|" /opt/stride-quest/.env
sudo ls -l /opt/stride-quest/.env
```
Puis recopie les deux secrets de VM2 : 🟩 `sudo cat /opt/stride-data/.env`, 🟦 `sudo nano /opt/stride-quest/.env`,
colle `POSTGRES_ADMIN_PASSWORD` et `REDIS_PASSWORD` (+ `VITE_MAPBOX_TOKEN` si l'équipe en a un), puis tape `clear` sur les deux VMs.
✅ `.env` en `-rw------- deploy deploy`.

**6.4 Premier déploiement (manuel, avant le runner)** — 💻 :
```powershell
git archive --format=tar HEAD -o $env:TEMP\stride.tar
```
```powershell
scp $env:TEMP\stride.tar vm1:/tmp/
```
🟦 :
```bash
sudo install -d -o deploy -g deploy /opt/stride-quest/src
sudo -u deploy tar -xf /tmp/stride.tar -C /opt/stride-quest/src
sudo -iu deploy
```
Tu es maintenant `deploy` :
```bash
cd /opt/stride-quest/src
COMPOSE="docker compose -p stride-quest -f infrastructure/deploy/vm1/compose.yml --env-file /opt/stride-quest/.env"
$COMPOSE build
$COMPOSE run --rm migrate
$COMPOSE up -d
$COMPOSE ps
curl -fsS --cacert /opt/stride-quest/certs/ca.crt https://10.1.136.55/health
exit
```
✅ `migrate` affiche `✔ Base à jour`, tous les services sont `healthy` et `/health` renvoie `{"status":"ok",…}`.

> Après la phase 7, cette copie manuelle ne sert plus (le runner a son propre dossier) :
> 🟦 `sudo rm -rf /opt/stride-quest/src`. Il reste dans `/opt/stride-quest` uniquement `.env` et `certs/`.
> ⚠️ Après `sudo -iu deploy`, attendre l'invite `deploy@…` avant de coller la suite.

**6.5 Vérifications de sécurité VM1** 🟦 :
```bash
sudo ss -tlnp | grep -v 127.0.0
```
✅ Seuls 22, 80, 443 et 8443 écoutent sur une adresse publique (`0.0.0.0`).

**Interface RabbitMQ** : 💻 `ssh -N sae-vm1-rabbitmq`, puis ouvre http://localhost:15672 sur ton PC
(utilisateur `stride`, mot de passe = `RABBITMQ_PASSWORD` du `.env`). `Ctrl+C` ferme le tunnel.

---

## Phase 7 — Déploiement automatique (runner GitHub auto-hébergé)

**Principe** : GitHub ne peut pas joindre les VMs, mais VM1 peut joindre GitHub. Le runner installé sur VM1
interroge GitHub en HTTPS sortant ; à chaque déploiement il récupère le code, construit les images, applique
les migrations, redémarre les conteneurs, puis vérifie `/health` en HTTPS.

**Déclenchement** (`.github/workflows/deploy.yml`) :
- après une **CI verte sur `develop`** : le code testé est le code déployé ; si la CI échoue, rien n'est
  déployé et la recette garde la version précédente ;
- à la main : onglet Actions → *Deploy recette* → *Run workflow*, en sélectionnant la branche `develop`
  (par ex. après une modification du `.env` de VM1). Le commit sélectionné doit déjà avoir une CI `push`
  réussie sur `develop`. Le contrôle s'effectue avant de solliciter le runner de recette.

Les branches de fonctionnalité (`feature/…`) ne passent la CI que par leur PR (événement `pull_request`, relancé
à chaque push sur la branche) et ne sont **jamais** déployées. Un push sans PR, ou sur une PR en conflit avec
develop, ne lance aucune CI : ouvrir la PR tôt, en brouillon au besoin.
```
feature/xxx ──push sans PR──► pas de CI
     └──PR ouverte──► CI pull_request à chaque push          (pas de déploiement)
          └──relecture──► merge dans develop ──► CI push ──► CI verte ──► déploiement auto sur les VMs
```

**7.1 Jeton d'enregistrement** : il faut être **administrateur du repo** (lMasshu, ou toi si tu as reçu
ce droit) : Settings → Actions → Runners → *New self-hosted runner* → Linux x64. La page affiche
l'URL de téléchargement, le SHA-256 et un jeton valable 1 h.

**7.2 🟦 Installation** (remplace les valeurs `<…>` par celles de la page GitHub) :
```bash
sudo -iu deploy
mkdir -p ~/actions-runner && cd ~/actions-runner
curl -fsSL -o runner.tar.gz <URL_DU_TAR_GZ>
echo "<SHA256>  runner.tar.gz" | sha256sum -c
tar xzf runner.tar.gz
./config.sh --url https://github.com/lMasshu/strave-like-rpg --token <JETON> --name vm1 --labels stride-vm1 --unattended
exit
```
```bash
sudo bash -c 'cd /home/deploy/actions-runner && ./bin/installdependencies.sh && ./svc.sh install deploy && ./svc.sh start && ./svc.sh status'
```
✅ Sur GitHub, le runner `vm1` apparaît en *Idle*.

**7.3 Test** : vérifier sur VM1 que le runner attend du travail, puis lancer un déploiement
(*Run workflow*, ou un merge sur `develop`) et le suivre dans l'onglet Actions :
```bash
sudo journalctl -u 'actions.runner*' -n 5 --no-pager
```
✅ `Listening for Jobs`, puis le job *Deploy recette* tout vert.

**Redéployer à la main sans GitHub** (dépannage) : le dernier code déployé est dans le dossier du runner.
```bash
sudo -iu deploy
```
puis, une fois l'invite `deploy@…` affichée :
```bash
cd /home/deploy/actions-runner/_work/strave-like-rpg/strave-like-rpg
COMPOSE="docker compose -p stride-quest -f infrastructure/deploy/vm1/compose.yml --env-file /opt/stride-quest/.env"
$COMPOSE build && $COMPOSE run --rm migrate && $COMPOSE up -d
exit
```

> Sécurité du runner : le repo est privé, mais un collaborateur pourrait écrire un workflow qui cible ce runner.
> L'accès en écriture au repo doit donc rester limité à l'équipe.

---

## Phase 8 — Tests par l'équipe

Prérequis : être sur le réseau IUT ou le VPN IUT, et avoir installé `ca.crt` :
- **Windows** : `Import-Certificate -FilePath ca.crt -CertStoreLocation Cert:\CurrentUser\Root` (valide la fenêtre qui s'ouvre). Chrome et Edge l'utilisent ; Firefox aussi par défaut.
- **Android** : Paramètres → Sécurité → Plus de paramètres → Chiffrement et identifiants → Installer un certificat → **Certificat CA** → `ca.crt`.
- **iOS** : envoyer `ca.crt` (mail ou AirDrop) → Réglages → *Profil téléchargé* → Installer, puis Réglages → Général → Informations → Réglages des certificats → activer la confiance totale.

**Web** : https://10.1.136.55 (PC et navigateur du téléphone ; la géolocalisation fonctionne car la page est en HTTPS).

**APK Android (debug)** : dans `mobile-ionic/.env`, mettre `VITE_API_BASE_URL=https://10.1.136.55`, puis
`npm run build`, `npx cap sync android` et un build *debug* dans Android Studio (voir `docs/build-android.md`).
Les builds debug font confiance aux CA utilisateur (`res/xml/network_security_config.xml`), les builds release non.

### Notifications push Android (FCM)

Le projet Firebase doit être le même côté API et dans le `google-services.json` de l’APK. Le JSON **du compte de service** reste sur VM1 : Docker monte `/opt/stride-quest/firebase` en lecture seule, uniquement dans le conteneur API. Laisser `FCM_PROJECT_ID` vide pour déployer sans push.

1. Depuis le PC sur le réseau de l’IUT ou son VPN, transférer la clé de recette dans un dossier SSH privé. Adapter le chemin local au fichier téléchargé depuis Firebase **Comptes de service** :

   ```powershell
   ssh vm1 "umask 077; mkdir -p ~/.stride-secrets; chmod 700 ~/.stride-secrets"
   scp "$env:LOCALAPPDATA\StrideQuest\firebase-admin.json" vm1:.stride-secrets/service-account.json
   ```

2. Sur VM1, installer le fichier en lecture seule pour le groupe `1000` (`node` dans le conteneur API) :

   ```bash
   sudo install -d -o root -g 1000 -m 0750 /opt/stride-quest/firebase
   sudo install -o root -g 1000 -m 0640 "$HOME/.stride-secrets/service-account.json" /opt/stride-quest/firebase/service-account.json
   rm -- "$HOME/.stride-secrets/service-account.json"
   sudoedit /opt/stride-quest/.env
   ```

   Renseigner `FCM_PROJECT_ID` avec l’identifiant du projet (par exemple `velocity-60893`), sans écrire le contenu de la clé dans `.env`. Le rôle Firebase du compte de service doit autoriser l’envoi FCM ; le conteneur API doit pouvoir joindre `oauth2.googleapis.com` et `fcm.googleapis.com` en HTTPS sortant. Aucun port entrant supplémentaire n’est requis.

3. Après fusion de la PR sur `develop`, laisser le workflow **Deploy recette (VM IUT)** rejouer `init.sql` puis toutes les migrations de `database/migrations/` (dont `028_android_push.sql` et `029_push_message_sender.sql`) par le service `migrate` (`infrastructure/deploy/vm1/migrate/migrate.sh`), avant de redémarrer les services. Aucune migration ne s'applique à la main. Si seule la configuration de VM1 change, relancer le workflow manuellement sur un commit de `develop` dont la CI a réussi. Le contrôle `/health` du workflow ne valide pas FCM.
4. Construire un APK debug avec `VITE_API_BASE_URL=https://10.1.136.55`, `google-services.json` dans `mobile-ionic/android/app/` et `STRIDE_ANDROID_LOCAL_API` non défini. Se déconnecter de l’APK USB local avant de le remplacer. Installer la CA de l’IUT sur le téléphone, rejoindre le réseau ou le VPN IUT, puis activer **Messages** dans l’APK IUT et faire le test à deux comptes du [guide Android](build-android.md#notifications-push-android-fcm).

### Carte Mapbox et connexion Google (optionnelles)

Sans ces valeurs, l'appli fonctionne : la carte passe en mode libre (OpenStreetMap / CARTO) et le
bouton Google est désactivé. Ce ne sont pas des secrets (elles finissent dans le JS du front), mais
elles restent dans le `.env` de VM1, pas dans git.

1. **Récupérer les valeurs** auprès du dev qui gère les comptes (son `mobile-ionic/.env`) :
   `VITE_MAPBOX_TOKEN` (`pk.…`), le **domaine** et le **Client ID** Auth0.
2. **Dans Auth0** (Applications → l'appli de type *Single Page Application* → Settings), ajouter
   `https://10.1.136.55` dans *Allowed Callback URLs*, *Allowed Logout URLs* et *Allowed Web Origins*.
   Conseillé côté Mapbox : restreindre le jeton aux URL `https://10.1.136.55` et `https://localhost`.
3. 🟦 `sudo nano /opt/stride-quest/.env` : renseigner `VITE_MAPBOX_TOKEN`, `AUTH0_DOMAIN` (sans `https://`),
   `AUTH0_CLIENT_ID` (laisser `AUTH0_AUDIENCE` vide).
4. Redéployer (Actions → *Deploy recette* → *Run workflow*) : le front est reconstruit avec ces valeurs
   (elles sont intégrées au JS au moment du build) et l'API vérifie les jetons Google auprès d'Auth0.

> Limite connue : `loginWithPopup` fonctionne dans un navigateur ; dans l'APK Capacitor, la fenêtre
> popup n'est pas gérée par la WebView. La connexion Google native est un chantier côté devs.

### Identité Android : Google natif et clés d'accès (PR #160, optionnelles)

Le web garde Auth0. Ces réglages ne concernent que l'APK de recette (`io.ionic.starter.recette`).
Les migrations `032_auth_challenges.sql` et `033_passkeys.sql` sont jouées par la tâche `migrate`
du déploiement : rien à faire côté base. Le compose transmet les quatre variables à l'API ; vides,
les deux fonctions sont désactivées et l'API démarre normalement.

**Google natif** — 🟦 `sudo nano /opt/stride-quest/.env` :
- `GOOGLE_NATIVE_CLIENT_ID` = l'identifiant du **client Web** OAuth donné dans la PR #160 (public,
  même valeur que `VITE_ANDROID_GOOGLE_CLIENT_ID` dans l'APK) ;
- `GOOGLE_NATIVE_AUTH0_SUB_CONFIRMED=false` tant que le dev n'a pas vérifié sur le tenant Auth0 que
  `auth0_sub` vaut `google-oauth2|<sub Google>` (sinon un joueur existant obtiendrait un second compte).
  L'API n'active la connexion native qu'avec `true` : passer à `true`, puis redéployer.

**Clés d'accès** — le gestionnaire Android télécharge `https://<PASSKEY_RP_ID>/.well-known/assetlinks.json`
depuis Internet. VM1 n'est joignable que depuis le réseau de l'IUT : **on n'expose pas VM1**, on publie
ce fichier ailleurs. Le domaine des clés (RP) peut être différent de l'URL de l'API.

1. **Héberger `assetlinks.json` sur un domaine public HTTPS** contrôlé par l'équipe. Solution gratuite :
   le site GitHub Pages personnel du propriétaire du dépôt (`<compte>.github.io`, en minuscules) :
   dépôt public `<compte>.github.io` contenant un fichier vide `.nojekyll` (sinon Jekyll ignore les
   dossiers commençant par un point) et `.well-known/assetlinks.json` (contenu dans la PR #160), puis
   Settings → Pages → *Deploy from a branch*. Le fichier ne contient que des empreintes publiques.
2. **Vérifier depuis le PC** (pas besoin du VPN) : `200`, `content-type: application/json`, aucune redirection.
   ```powershell
   curl.exe -sSI https://<compte>.github.io/.well-known/assetlinks.json
   ```
3. 🟦 `sudo nano /opt/stride-quest/.env` : renseigner **les deux** variables, ou aucune (l'API refuse de
   démarrer avec une seule, et le déploiement échouerait au contrôle `/health`) :
   `PASSKEY_RP_ID=<compte>.github.io` et `PASSKEY_ANDROID_ORIGINS=android:apk-key-hash:<…>` (PR #160).
   Si une autre clé signe l'APK, recalculer l'empreinte dans `assetlinks.json` et l'origine.
4. Redéployer (Actions → *Deploy recette* → *Run workflow*), puis vérifier que l'API a démarré :
   ```bash
   sudo docker logs --tail 20 stride-quest-api-1
   ```

**APK** — construite par le dev avec `VITE_API_BASE_URL=https://10.1.136.55`,
`VITE_ANDROID_GOOGLE_CLIENT_ID`, `VITE_ANDROID_PASSKEYS=true` et `VITE_ANDROID_PASSWORD_CREDENTIALS=true`
(`:app:assembleRecette`, voir `docs/build-android.md`). La variante recette hérite de *debug* : elle fait
confiance à la CA installée sur le téléphone, qui doit être sur le réseau ou le VPN de l'IUT.

### Panel d'administration (port 8443)

Adresse : **https://10.1.136.55:8443** (réseau ou VPN IUT, `ca.crt` installée). Nginx le sert en HTTPS
avec le même certificat que l'appli ; le conteneur `admin-dashboard` ne publie aucun port.

1. 🟦 **Pare-feu de VM1** (une fois, sur une VM déjà installée) :
   ```bash
   sudo ufw allow 8443/tcp comment 'panel admin (HTTPS)'
   ```
   Docker contourne UFW pour ses ports publiés : 8443 répond dès le déploiement. La règle garde UFW
   conforme à ce qui est réellement ouvert, comme pour 80 et 443.
2. 🟩 **Donner le rôle admin** à un compte existant de l'appli (sur VM2, adapter l'e-mail) :
   ```bash
   sudo docker exec -it stride-data-postgres-1 psql -U stride_admin -d stride_quest -c "UPDATE players SET role = 'admin' WHERE email = 'prenom.nom@exemple.fr';"
   ```
   ✅ `UPDATE 1`. Se connecter ensuite au panel avec l'e-mail et le mot de passe de ce compte.

Protections : connexion limitée à 20 essais par minute et par IP (Nginx), rôle revérifié par l'API à
chaque connexion, cookie de session `Secure`, `HttpOnly` et `SameSite=Strict`, jeton CSRF sur chaque
formulaire. Limite : tout le réseau de l'IUT voit la page de connexion ; seul un mot de passe admin la
protège. Durcissement possible plus tard : certificat client signé par la CA maison.

### Export Strava (optionnel)

Le compose transmet déjà les variables `STRAVA_*` à l'API ; les migrations `014` et `015` sont jouées
par `migrate`. Strava ne rappelle pas le serveur : il redirige seulement le **navigateur** du joueur vers
le callback, donc une adresse privée de l'IUT convient. L'API appelle `www.strava.com` en HTTPS sortant.

1. **Le dev propriétaire de l'application Strava** (https://www.strava.com/settings/api) met
   `10.1.136.55` dans *Authorization Callback Domain* (sans `https://` ni chemin ; un seul domaine par
   application) et transmet en privé le *Client ID* et le *Client Secret* (secret : jamais sur un salon).
2. 🟦 `sudo nano /opt/stride-quest/.env` : renseigner
   ```
   STRAVA_CLIENT_ID=<Client ID>
   STRAVA_CLIENT_SECRET=<Client Secret>
   STRAVA_TOKEN_KEY=
   STRAVA_CALLBACK_URL=https://10.1.136.55/api/strava/callback
   STRAVA_RETURN_URL=https://10.1.136.55/parametres
   ```
   puis générer la clé de chiffrement des jetons Strava directement dans le fichier :
   ```bash
   sudo sed -i "s|^STRAVA_TOKEN_KEY=.*|STRAVA_TOKEN_KEY=$(openssl rand -hex 32)|" /opt/stride-quest/.env
   ```
   Ne plus la changer : une nouvelle clé rend illisibles les liaisons existantes (les joueurs doivent
   relier Strava à nouveau).
3. Redéployer (Actions → *Deploy recette* → *Run workflow*). Si une des cinq valeurs manque ou si la clé
   n'est pas en hexadécimal sur 64 caractères, l'API démarre sans Strava (bouton désactivé).
4. Tester : **Paramètres → Applications → Strava → Connecter**, autoriser chez Strava, puis exporter une
   sortie depuis son détail. Sur Android, fermer l'onglet Strava après l'autorisation.

### Mot de passe oublié : envoi des e-mails

L'API envoie les liens par **SMTP** si `SMTP_HOST` est rempli, sinon par **Resend**. Sans domaine vérifié,
Resend n'envoie qu'à l'adresse de son propre compte : pour écrire à tous les joueurs sans domaine, passer
par un compte Gmail (port 465 ouvert en sortie depuis VM1, vérifié le 11/12).

1. Sur le compte Gmail d'envoi : activer la **validation en 2 étapes**, puis créer un **mot de passe
   d'application** (Compte Google → Sécurité → Mots de passe des applications). Ne jamais utiliser le mot
   de passe du compte.
2. 🟦 `sudo nano /opt/stride-quest/.env` : renseigner
   ```
   PASSWORD_RESET_WEB_ORIGIN=https://10.1.136.55
   PASSWORD_RESET_MAIL_FROM=<adresse Gmail>
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_USER=<adresse Gmail>
   SMTP_PASSWORD=<mot de passe d'application>
   ```
   L'expéditeur doit être l'adresse Gmail elle-même : Gmail remplace toute autre adresse.
3. Recréer l'API (un redémarrage ne relit pas le `.env`) : *Deploy recette*, ou
   `docker compose … up -d --no-build api` depuis le dossier du runner. Une configuration SMTP incomplète
   ou un port autre que 465/587 empêche l'API de démarrer.
4. Tester **Mot de passe oublié** avec un compte qui a un mot de passe (rien n'est envoyé à un compte
   uniquement Google). Gmail limite l'envoi à environ 500 messages par jour.

---

## Phase 9 — Durcissement final

**9.1 Désactiver l'authentification SSH par mot de passe** — 💻 :
```powershell
scp infrastructure\deploy\common\sshd-hardening.conf vm1:/tmp/
```
```powershell
scp infrastructure\deploy\common\sshd-hardening.conf vm2:/tmp/
```
🟦🟩 (**garde la session ouverte** pendant le test) :
```bash
sudo install -m 644 /tmp/sshd-hardening.conf /etc/ssh/sshd_config.d/10-stride-hardening.conf
sudo sshd -t && sudo systemctl reload ssh
sudo sshd -T | grep -Ei '^(passwordauthentication|kbdinteractiveauthentication|permitrootlogin)'
```
💻 Dans un **nouveau** terminal :
```powershell
ssh vm1 true
```
```powershell
ssh -o PubkeyAuthentication=no vm1
```
✅ La première commande passe ; la seconde est refusée (`Permission denied (publickey)`).

**9.2 VM2 joignable en SSH uniquement via VM1** : décommente `ProxyJump vm1` dans `~/.ssh/config`. Le saut
passe par VM1, donc ta clé doit être acceptée sur les deux. Teste `ssh vm2 hostname`, puis 🟩 :
```bash
sudo ufw allow from 10.1.136.55 to any port 22 proto tcp comment 'SSH depuis VM1'
sudo ufw status numbered
```
Supprime les deux règles `22/tcp ALLOW IN Anywhere` (IPv4 et IPv6) avec `sudo ufw delete <numéro>`, en
recommençant `status numbered` entre les deux, car les numéros changent. Retente ensuite `ssh vm2 hostname`.

**9.3 💻 Contrôle final des ports**
```powershell
foreach ($p in 22,80,443,8443,8080,15672,5672,3000) { "VM1 $p : " + (Test-NetConnection 10.1.136.55 -Port $p -WarningAction SilentlyContinue).TcpTestSucceeded }
```
```powershell
foreach ($p in 22,5432,6379) { "VM2 $p : " + (Test-NetConnection 10.1.136.70 -Port $p -WarningAction SilentlyContinue).TcpTestSucceeded }
```
✅ VM1 : `True` pour 22/80/443/8443, `False` pour le reste. VM2 : tout à `False`.

**9.4 Relance automatique du réseau** — le 7/12, après un gel mémoire, `systemd-networkd` a laissé `ens18`
en échec sans renouveler le bail DHCP : VM1 est restée 28 h hors ligne. Un minuteur vérifie toutes les
2 minutes que `ens18` a une adresse et n'est pas en échec, sinon il lance `networkctl reconfigure ens18`.
💻 :
```powershell
scp infrastructure\deploy\common\network-watchdog.* vm1:/tmp/
```
```powershell
scp infrastructure\deploy\common\network-watchdog.* vm2:/tmp/
```
🟦🟩 :
```bash
sudo install -m 755 /tmp/network-watchdog.sh /usr/local/sbin/network-watchdog
sudo install -m 644 /tmp/network-watchdog.service /tmp/network-watchdog.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now network-watchdog.timer
systemctl list-timers network-watchdog.timer
```
✅ Le minuteur apparaît avec une prochaine exécution. Ses interventions se lisent avec
`journalctl -t network-watchdog`.

---

## Contrat pour les devs (apps/ws)

- Chaque app contient `package.json` + `package-lock.json`, un script `build` qui produit `dist/index.js`, et écoute sur `0.0.0.0`.
- Variables fournies : `AMQP_URL` (api, workers), `REDIS_URL` (ws), `DATABASE_URL` (api, workers), `JWT_SECRET` (api, ws), `PORT` (`3001` pour ws).
- Le service WebSocket est exposé sur `wss://10.1.136.55/ws/…` : Nginx transmet le chemin complet, `/ws/` compris.
- Pour activer `ws` : `COMPOSE_PROFILES=realtime` dans `/opt/stride-quest/.env`. Le worker des défis collectifs, déjà écrit dans `apps/api`, démarre sans profil (voir plus bas).
- Nginx ne limite que les poignées de main WebSocket (10/min/IP). La limite de 1 position / 3 s **à l'intérieur** du WebSocket doit être appliquée par `apps/ws`.
- L'API lit `CORS_ORIGINS` et `TRUST_PROXY` (voir `apps/api/.env.example`).

## Dépannage rapide

| Symptôme | Commande |
|---|---|
| Un conteneur redémarre en boucle | 🟦 `sudo docker logs --tail 100 stride-quest-api-1` (ou `-nginx-1`, `-rabbitmq-1`) |
| L'API n'atteint pas la base | 🟦 `sudo wg show` (handshake récent ?), `nc -zv 10.10.0.2 5432` ; 🟩 `sudo ufw status` |
| 502 sur `/ws/` | Normal tant que `apps/ws` n'existe pas |
| Erreur de certificat sur le téléphone | `ca.crt` installé en **certificat CA** (pas « VPN et applis ») ; pour l'APK, uniquement en build debug |
## Worker des défis collectifs

Le service `workers` (`dist/raidWorker.mjs`, même image de compilation que l'API) démarre à chaque
déploiement. Il relaie les lots de `raid_jobs` (PostgreSQL) vers la file RabbitMQ `raid.batches.v1`,
puis les applique. Tant que l'API a `RAID_WORKER_ENABLED=false`, elle applique chaque contribution
elle-même pendant la requête : le worker et RabbitMQ restent alors inactifs.

**Activer la file** (après `011_raid_queue.sql`, jouée par `migrate`) :
1. 🟦 Vérifier que le worker est connecté :
   `sudo docker logs --tail 5 stride-quest-workers-1` doit afficher « Worker raid : file RabbitMQ connectée ».
2. 🟦 `sudoedit /opt/stride-quest/.env` : `RAID_WORKER_ENABLED=true`, puis recréer l'API
   (*Deploy recette*, ou `up -d --no-build api` depuis le dossier du runner).
3. Tester : une sortie qui contribue à un défi collectif doit faire avancer sa progression.

Ne jamais passer l'API à `true` sans worker démarré : les lots attendraient dans `raid_jobs` (rien
n'est perdu, ils repartent au retour du worker).

**Plusieurs workers** : `docker compose … up -d --no-build --scale workers=2`. La réservation des lots
(`FOR UPDATE SKIP LOCKED`) empêche de traiter un lot deux fois. La confirmation verrouille la table
des défis : deux workers apportent surtout la tolérance aux pannes, peu de débit en plus. Le
déploiement suivant revient à une seule copie.

**Supervision** :
- charge de chaque conteneur : 🟦 `sudo docker stats --no-stream` (lignes `api` et `workers` séparées) ;
- file RabbitMQ (messages en attente, débit, consommateurs) : interface `127.0.0.1:15672` par tunnel SSH ;
- lots en retard ou en échec (VM2) :
  `SELECT status, count(*), max(failed_attempts) FROM raid_jobs GROUP BY status;` puis `last_error`.

**Retour arrière** : remettre `RAID_WORKER_ENABLED=false` et recréer l'API. Le worker, toujours
démarré, termine les lots déjà reçus. Pour reprendre un lot épuisé après correction, remettre à zéro
`failed_attempts` et `publish_after` dans `raid_jobs`.

## Sauvegardes (Borg)

Dépôt Borg chiffré sur **VM1** (`/var/backups/borg`), alimenté chaque nuit à 03:15 par borgmatic
(`/etc/cron.d/stride-borgmatic`). La base est sauvegardée hors de la machine qui la porte (VM2).

| Contenu | Origine |
|---|---|
| Base `stride_quest` (`pg_dump` via le tunnel, photos comprises : elles sont en base) | VM2 |
| `.env`, certificats, clé Firebase, WireGuard, UFW, `sshd_config.d` | VM1 |
| Archive de config de VM2 (`/opt/stride-data`, WireGuard, UFW, SSH) | VM2, instantané manuel |

Le code et les images Docker ne sont pas sauvegardés : git et le déploiement les reconstruisent.

- **Taille** : environ 0,7 Mo par sauvegarde : une base de quelques Mo tient dans un ou deux blocs Borg, la déduplication joue peu à cette taille. Moins de 25 Mo pour 30 jours.
- **Quota de 2 Go** (`borg init --storage-quota`) : au-delà, Borg refuse d'écrire, le disque de VM1 n'est jamais rempli.
- **Rétention** : 30 sauvegardes quotidiennes (`keep_daily: 30`), puis suppression (RGPD).
- **Vérifications** : dépôt chaque semaine, archives chaque mois (`checks`).
- **Test de restauration** le 1er de chaque mois à 04:30 (`/usr/local/sbin/stride-restore-test`, journal `journalctl -t stride-restore-test`) : dernière sauvegarde restaurée dans un conteneur `postgis` jetable sans réseau, puis comparée à la production.
- **Supervision** : chaque sauvegarde et chaque test réussis écrivent leur heure dans `/var/lib/node_exporter/textfile` ; une alerte part si la sauvegarde a plus de 26 h ou le test plus de 35 jours.

**Installer ou mettre à jour** (idempotent) :
1. 🟨 VM2 : `sudo bash export-config-vm2.sh <utilisateur>` (copie de `infrastructure/deploy/backup/`).
2. Depuis le PC : `scp -3 sae-vm2:vm2-config.tgz sae-vm1:` puis supprimer l'archive de VM2.
3. 🟦 VM1 : `sudo bash install-vm1.sh <utilisateur>` : paquets, dépôt, config, planification,
   1re sauvegarde et restauration test dans un conteneur `postgis` jetable sans réseau.

À refaire après un changement de config sur VM2 (étapes 1 à 3) ou de mot de passe PostgreSQL (étape 3).

**Phrase de passe** : `/etc/borgmatic/passphrase` (root, 600). La recopier dans un gestionnaire de
mots de passe : sans elle, les sauvegardes sont illisibles.

**Consulter** (🟦 VM1) : `sudo borgmatic list`, `sudo borgmatic info`, `sudo du -sh /var/backups/borg`,
journal : `journalctl -t borgmatic`.

**Restaurer la base** : extraire le dump puis le restaurer, jamais `borgmatic restore` sans cible
(il écrirait sur la base de production) :
```bash
sudo borgmatic extract --archive latest --path root/.borgmatic --destination /tmp/restore
# Dump : /tmp/restore/root/.borgmatic/postgresql_databases/10.10.0.2/stride_quest
pg_restore -h 10.10.0.2 -U stride_admin -d <base cible> --no-owner --no-privileges <dump>
```
Le test de restauration complet se relance à la main : 🟦 `sudo stride-restore-test`.

## Supervision (Prometheus, Grafana, Alertmanager)

Hébergée sur **VM2** (`/opt/stride-monitoring`, fichiers dans `infrastructure/deploy/vm2/monitoring/`) :
VM2 n'est pas exposée et surveille VM1. Prometheus **va chercher** les mesures de VM1 par le tunnel
WireGuard ; VM1 n'a aucun accès à la supervision. Aucun port sur le réseau : Grafana (3000),
Prometheus (9090) et Alertmanager (9093) n'écoutent que sur `127.0.0.1` de VM2.

| Mesure | Collecteur |
|---|---|
| CPU, mémoire, disque des 2 VMs | `node-exporter` (VM1 : `10.10.0.1:9100`) |
| CPU et mémoire de chaque conteneur | `cadvisor` (VM1 : `10.10.0.1:8081`) |
| File des défis collectifs, workers connectés | plugin Prometheus de RabbitMQ (`10.10.0.1:15692`) |
| Disponibilité et temps de réponse de l'API et du panel | sonde `blackbox` (HTTPS, CA du projet) |
| Âge de la dernière sauvegarde et du dernier test de restauration | fichiers texte de borgmatic (VM1) |

Les collecteurs de VM1 sont dans son compose (réseau hôte, écoute sur le tunnel seulement) ;
`supervision-vm1.sh` ouvre 9100 et 8081 à `10.10.0.2` sur `wg0` et fait démarrer Docker après le tunnel.
Historique : 15 jours ou 2 Go. L'API n'expose pas de métriques : ses erreurs 500 ne sont pas comptées,
seule sa disponibilité l'est.

**Alertes Discord** (`alerts.yml`) : cible injoignable, site indisponible, disque < 15 %, mémoire < 10 %,
conteneur manquant (VM1) ou PostgreSQL arrêté, aucun worker sur la file, file bloquée,
sauvegarde ou test de restauration en retard. Envoi sortant uniquement, sans données de joueurs.
L'URL du webhook est un secret : `/opt/stride-monitoring/secrets/discord_webhook` (440, lisible
par Alertmanager seulement). Limite : si VM2 tombe, aucune alerte ne part.

**Installer ou mettre à jour** :
1. 🟦 VM1 : `sudo bash supervision-vm1.sh` (une fois), puis déployer le compose de VM1.
2. Copier `infrastructure/deploy/vm2/monitoring/` sur VM2 et `ca.crt` (public) dans son dossier `blackbox/`.
3. 🟨 VM2 : `sudo bash install.sh` depuis cette copie. La 1re fois, il demande l'URL du webhook
   (saisie masquée) et génère le mot de passe Grafana (`/opt/stride-monitoring/.env`). Il vérifie
   les configurations, démarre la pile, liste les cibles et envoie une alerte de test sur Discord.

**Ouvrir Grafana** depuis le PC (VPN IUT) : `ssh -N -L 3000:127.0.0.1:3000 sae-vm2`, puis
<http://localhost:3000> (utilisateur `admin`, mot de passe : 🟨 `sudo cat /opt/stride-monitoring/.env`),
tableau « Stride Quest — supervision ». Même principe pour Prometheus (9090) et Alertmanager (9093).
