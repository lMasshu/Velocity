# 📐 Architecture Système & Réseau — Stride Quest

Ce document détaille l'architecture logicielle, la topologie réseau, les flux de données et les choix d'ingénierie du projet **Stride Quest**.

---

## 1. Topologie Réseau : Modèle 2 Machines Virtuelles (VM)

Pour garantir la sécurité des données sportives, isoler la base de données et encaisser la charge des événements de raid en direct, l'infrastructure est découpée en **deux machines virtuelles distinctes** :

```text
               ┌───────────────────────────────┐
               │  Stride Quest (Client Mobile) │
               └──────────────┬────────────────┘
                              │
               ┌──────────────┴──────────────┐
               │   HTTPS (REST + flux SSE)   │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│  VM 1 : Applicative (Seule machine exposée sur Internet)    │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │              Nginx (Reverse Proxy & TLS)            │   │
│   │     - Terminaison TLS / Certificats HTTPS       │   │
│   │     - Rate Limiting (anti DDoS & brute force)       │   │
│   │     - Routage dynamique selon chemin d'URL          │   │
│   └───────────────┬─────────────────────────────────────┘   │
│          /api/*   │                                         │
│                   ▼                                         │
│   ┌───────────────────────────────┐                         │
│   │  API REST (Fastify 5)         │                         │
│   │  - Auth JWT, profils, défis   │                         │
│   │  - Ingestion des activités    │                         │
│   │  - Filtre Anti-Triche synchr. │                         │
│   │  - Flux SSE des défis         │                         │
│   └───────────────┬───────────────┘                         │
│                   │ lots GPS (via PostgreSQL)               │
│                   ▼                                         │
│   ┌───────────────────────────────┐                         │
│   │  Worker des défis collectifs  │   [ RabbitMQ ]          │
│   │  (apps/api/src/raidWorker.mts)│◄──► file raid.batches.v1│
│   └───────────────┬───────────────┘                         │
└───────────────────┼─────────────────────────────────────────┘
                    │
════════════════════╪════════════════════════════════════════
                    │ Réseau Privé (VLAN / VPN)
┌───────────────────┼─────────────────────────────────────────┐
│  VM 2 : Données   ▼                                         │
│   ┌───────────────────────────────┐   ┌─────────────────┐   │
│   │  PostgreSQL 16 / PostGIS 3.4  │   │  Redis 7        │   │
│   │  - Tables: players, activities│   │  (provisionné,  │   │
│   │    raids, raid_jobs           │   │  non utilisé)   │   │
│   │  - Index spatiaux GiST (4326) │   │                 │   │
│   └───────────────────────────────┘   └─────────────────┘   │
│                                                             │
│   * Accès interdit depuis l'extérieur — écoute privée       │
└─────────────────────────────────────────────────────────────┘
```

---

## 2. Rôle des Composants

### A. VM 1 — Applicative
1. **Nginx** :
   - Point d'entrée unique de la plateforme (`port 443`).
   - Reverse proxy vers l'API Fastify (HTTP/JSON et flux SSE) ; le routage `/ws/*` vers un service WebSocket est prévu mais sans service derrière.
   - Protection contre le spam de positions (Rate limiting : 1 ping / 3-5 secondes max par client).
2. **API REST (`apps/api`)** :
   - Développée en **Fastify 5** et TypeScript.
   - Gère l'authentification (jeton `Authorization: Bearer`, voir `docs/api-reference.md`), la gestion de profil et la validation de fin de parcours.
   - Exécute le moteur **Anti-Triche synchrone** : si une sortie est suspecte (vitesse impossible), elle est rejetée immédiatement avant toute écriture.
   - Publie `activity.completed` après chaque sortie enregistrée, mais uniquement dans un publieur en mémoire (`apps/api/src/infrastructure/events/inMemoryEventPublisher.ts`) : aucun consommateur ne le lit.
   - Pour les défis collectifs, accepte les lots GPS (`POST /api/raids/batches/async`) et les écrit dans PostgreSQL.
3. **RabbitMQ (Message Broker)** :
   - Ne transporte que l'identifiant des lots GPS des défis collectifs, entre le worker (producteur, depuis la file durable écrite dans PostgreSQL) et le même worker (consommateur).
   - Absorbe les pics de lots sans les traiter dans le serveur HTTP.
4. **Worker des défis collectifs (`apps/api/src/raidWorker.mts`)** :
   - Processus Node séparé, construit avec l'API (`dist/raidWorker.mjs`, lancé par `npm --prefix apps/api run worker:raid`) ; il n'existe pas de dossier `apps/workers`.
   - Les lots GPS acceptés par l'API sont écrits dans PostgreSQL (`PgRaidQueue`, table `raid_jobs`) ; le worker les réclame et publie leur identifiant dans la file RabbitMQ durable `raid.batches.v1` (nom modifiable par `RAID_QUEUE_NAME`).
   - Il consomme cette file, confirme chaque lot dans PostgreSQL (`PgLiveRaids`), puis PostgreSQL émet `NOTIFY raid_changed`.
5. **Diffusion en direct (SSE, sans service dédié)** :
   - L'API écoute `raid_changed` (`LISTEN`) quand `RAID_WORKER_ENABLED=true` et prévient les clients connectés à `GET /api/raids/events` (Server-Sent Events) ; les clients relisent ensuite le défi par HTTP.
   - `apps/ws` (service WebSocket) n'existe pas : le service `ws` de `infrastructure/deploy/vm1/compose.yml` reste sous le profil `realtime`, dormant tant que `COMPOSE_PROFILES=realtime` n'est pas activé. Le service `workers` (ce worker) démarre à chaque déploiement et reste inactif tant que l'API a `RAID_WORKER_ENABLED=false`.

### B. VM 2 — Données (Privée)
1. **PostgreSQL 16 & PostGIS 3.4** :
   - Source de vérité durable et relationnelle.
   - Modélisation géométrique `GEOMETRY(LineString, 4326)` pour stocker l'intégralité du chemin GPS parcouru.
   - Index GiST spatiaux (`CREATE INDEX ... USING GIST(track);`) pour les recherches de proximité (`ST_DWithin`) et les croisements géographiques.
2. **Redis 7** :
   - Provisionné dans le déploiement (variable `REDIS_URL` transmise à l'API) mais non utilisé par le code actuel : aucun module de `apps/api` ne s'y connecte.

---

## 3. Cycle de Vie Complet d'une Course

Voici la séquence chronologique d'un entraînement, du premier fix GPS jusqu'à l'effet sur un défi collectif :

```mermaid
sequenceDiagram
    autonumber
    actor Sportif as 🏃 Joueur Mobile
    participant Mobile as 📱 Ionic / Capacitor
    participant Nginx as 🛡️ Nginx
    participant API as ⚡ API REST Fastify
    participant Rabbit as 🐰 RabbitMQ
    participant Worker as ⚙️ Worker Raid
    participant PostGIS as 🐘 PostgreSQL / PostGIS

    Sportif->>Mobile: Démarre la course
    Mobile->>Mobile: Acquisition GPS temps réel (cadence 1000 ms, filtre accuracy <= 25m)
    Sportif->>Mobile: Appuie sur "Terminer"
    Mobile->>Nginx: POST /api/activities (GeoJSON, chrono, distance, D+)
    Nginx->>API: Proxy vers apps/api
    API->>API: Validation Anti-Triche (vitesse < 35 km/h, temps valide)
    API->>PostGIS: Sauvegarde activité (track LineString) & incrément XP joueur
    API->>API: Publie 'activity.completed' (publieur en mémoire, aucun consommateur)
    API-->>Mobile: 201 Created (XP gagné, nouveau niveau, résumé)
    Mobile-->>Sportif: Toast de félicitations & Level Up

    Note over Rabbit,Worker: Défis collectifs (lots GPS envoyés pendant la sortie)
    Mobile->>API: POST /api/raids/batches/async (lot de points GPS)
    API->>PostGIS: Enregistre le lot durable (table raid_jobs)
    API-->>Mobile: 202 Accepted (batchId)
    Worker->>PostGIS: Réclame les lots à publier
    Worker->>Rabbit: Publie l'identifiant du lot (file raid.batches.v1)
    Rabbit->>Worker: Livre l'identifiant au worker
    Worker->>PostGIS: Confirme le lot, met à jour le reste à atteindre, NOTIFY raid_changed
    PostGIS->>API: LISTEN raid_changed
    API-->>Mobile: Événement SSE (GET /api/raids/events) : le client relit le défi
```

---

## 4. Règles d'Ingénierie & Sécurité

### A. Modèle Anti-Triche (Anti-Spoofing GPS)
Les données du client ne sont jamais considérées comme intègres par défaut :
1. **Plafond de vitesse moyenne** :
   - Marche / Course : $\le 35\text{ km/h}$ ($9.72\text{ m/s}$).
   - Cyclisme : $\le 90\text{ km/h}$ ($25\text{ m/s}$).
2. **Contrôle de chronologie** :
   - `endedAt >= startedAt` obligatoire.
   - Si `distance > 0`, `durationSeconds > 0` obligatoire.
3. **Contrôle de cohérence spatiale** :
   - Vérification de la distance déclarée par rapport à la longueur réelle calculée par PostGIS :
     `ST_Length(geography(track))` à $\pm 10\%$.
   - Rejet des téléportations instantanées entre deux points consécutifs.

### B. Résolution de la Concurrence sur les Défis Collectifs
Lors d'événements communautaires, des centaines de sportifs peuvent faire avancer le même défi à la même seconde.
- **Interdiction formelle** de faire un `SELECT` suivi d'un `UPDATE` applicatif sur le reste à atteindre (risque de *race condition* et de contributions perdues).
- **Résolution actuelle** : le worker (`apps/api/src/raidWorker.mts`) traite chaque lot GPS dans une transaction PostgreSQL (`PgLiveRaids.confirm`), qui met à jour le reste à atteindre (`current_health`) et enregistre la contribution du joueur. La conception d'origine prévoyait un décrément atomique dans Redis (`DECRBY raid:<id>:hp`) ; le code n'utilise pas Redis aujourd'hui.
# Raids en direct : chemin actuel

Pour les raids GPS, le mode `RAID_WORKER_ENABLED=true` utilise **API → PostgreSQL (lot durable) → RabbitMQ → worker → PostgreSQL → SSE**. L’ancien schéma ci-dessous décrit la publication d’une activité après sauvegarde ; la sauvegarde ne déclenche pas le calcul du raid en direct. Voir la [recette Android](recette-raid-rabbitmq-android.md).
