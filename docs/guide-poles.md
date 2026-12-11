# 👥 Guide des Pôles Techniques (SAE) — Stride Quest

Ce document définit les rôles, les responsabilités, les livrables attendus et les contrats d'interfaces entre les différents pôles techniques du groupe **Stride Quest**.

---

## 1. Répartition des Responsabilités par Pôle

### 📱 1. Pôle Frontend / Mobile (`mobile-ionic/`)
- **Périmètre** : Application mobile sous Ionic React 9, React 19, TypeScript 5.8 et Capacitor 8.
- **Missions principales** :
  - Rendu cartographique vectoriel haute performance sous **Mapbox GL JS** (objectif : 60 FPS constants sans saccades GPU).
  - Gestion de la géolocalisation native via `@capacitor/geolocation` (cadence 1000 ms, filtre de précision $\le 25$m, suivi de cap fluide).
  - Interface utilisateur athlétique (Thème sombre *Lime Frost* avec contraste accessible).
  - Interaction avec l'API REST via le client HTTP `src/services/apiClient.ts`.
- **Fichiers clés** :
  - `src/features/map/Map.tsx` : écran Enregistrer (point d'entrée Ionic de la route `/enregistrer`).
  - `src/features/map/useWorkoutMap.ts` : pilotage de Mapbox (création, styles, tracés, marqueurs, suivi du joueur).
  - `src/features/recording/useActiveWorkout.ts` : machine à états sportive (distance, chrono, allure, tracé GeoJSON), indépendante de la carte.
  - `src/components/QuestRunHud.tsx` : affichage tête haute unifié de quête.
  - `src/services/apiClient.ts` : consommateur de l'API REST.
- **Où ranger un fichier** (#166) : le mobile est rangé par fonctionnalité ; `components/`, `hooks/`, `services/` et `data/` ne gardent que le code commun à plusieurs fonctionnalités. Le dossier `pages/` n'existe plus.
  - Un fichier utilisé par une seule fonctionnalité va dans `src/features/<fonctionnalité>/`, avec son style (`.css`) et ses tests (`.test.ts(x)`) juste à côté. Fonctionnalités : `features/map/` (écran Enregistrer et Mapbox), `features/recording/` (choix du sport, HUD, `useActiveWorkout`, `workoutRecording`), `features/challenges/` (onglet Défis : défis du jour, défis collectifs, aperçus de tracé), `features/teams/` (équipes, profil d'équipe et duels dans `teams/duels/`), `features/home/` (Accueil, maître de guilde), `features/profile/` (Profil et ses panneaux), `features/friends/` (Amis, profil d'un ami, Messages, signalement), `features/activity/` (détail d'une sortie, graphiques, récit, export), `features/routes/` (bibliothèque et détail des parcours), `features/settings/` (Paramètres, Mes données et la vitrine Récompenses, qui partage `Settings.css` et l'aperçu du marqueur avec Paramètres › Apparence), `features/notifications/` et `features/auth/` (écran de connexion et validation de son formulaire ; la session et Auth0 restent dans `src/auth/`).
  - Un fichier utilisé par plusieurs fonctionnalités reste dans le dossier commun de son type. C'est le cas du GPS (`hooks/useGeolocationTracker`), de la file hors ligne (`services/workoutOutbox`, utilisée aussi par Défis) et du client d'API (`services/apiClient` et `services/api/`).
  - Quand un fichier d'une fonctionnalité devient utile ailleurs, le remonter dans le dossier commun plutôt que de l'importer depuis une autre fonctionnalité.
  - Deux fichiers d'un même dossier ne doivent pas différer que par la casse (comme l'étaient `ActivityStory.tsx` et `activityStory.ts`) : Windows et macOS les confondent. Nommer le service d'après ce qu'il calcule (`storyLines.ts`, `suggestionReason.ts`).
- **Commandes quotidiennes** :
  ```bash
  npm --prefix mobile-ionic run dev         # Serveur de développement web
  npm --prefix mobile-ionic run test.unit   # Tests unitaires Vitest
  npm --prefix mobile-ionic run lint        # Linter ESLint
  ```

---

### ⚡ 2. Pôle Backend / API REST (`apps/api/`)
- **Périmètre** : Microservice HTTP sous Fastify 5 et TypeScript.
- **Missions principales** :
  - Exposition des routes REST d'authentification, de profils de joueurs et de soumission de courses.
  - Validation stricte des schémas de requêtes via **Zod**.
  - Exécution du moteur **Anti-Triche** synchrone (plafonds de vitesse à 35 km/h course et 90 km/h vélo, cohérence temporelle).
  - Calcul du gain d'expérience (XP) et détection des montées de niveau (*Level Up*).
  - Publication des événements d'activités validées dans le bus **RabbitMQ**.
- **Fichiers clés** :
  - `src/core/services/antiCheatService.ts` : règles de détection de triche et téléportation.
  - `src/core/services/activityService.ts` : calcul d'XP, mise à jour joueur et émission d'événements.
  - `src/infrastructure/http/app.ts` : serveur Fastify et déclaration des routes REST.
  - `src/core/ports/` : interfaces découplées (`IActivityRepository`, `IPlayerRepository`, `IEventPublisher`).
- **Commandes quotidiennes** :
  ```bash
  npm run api:dev      # Lancement avec rechargement automatique (tsx)
  npm run api:test     # Tests d'intégration Fastify
  npm run api:build    # Compilation TypeScript vers dist/
  ```

---

### 🐘 3. Pôle Base de Données (`database/`)
- **Périmètre** : PostgreSQL 16 avec extensions spatiales **PostGIS 3.4** et **pgcrypto**.
- **Missions principales** :
  - Définition et évolution du schéma relationnel (`database/init.sql`).
  - Modélisation géométrique des tracés sous forme `GEOMETRY(LineString, 4326)`.
  - Optimisation des requêtes par index spatiaux **GiST** (`activities_track_gist_idx`).
  - Mise à disposition des fonctions natives PostGIS pour le backend :
    - `ST_DWithin` : détection d'entrée d'un joueur dans le rayon d'un POI ou d'un boss.
    - `ST_Length` : mesure exacte de distance parcourue sur le géoïde terrestre.
- **Guide pour le pôle BDD** :
  - Consultez `apps/api/src/infrastructure/repositories/postgres/README.md` pour les requêtes SQL cibles préparées par le backend.
- **Lancement local** :
  ```bash
  docker compose -f infrastructure/docker-compose.yml up -d postgres
  # Connexion psql locale :
  docker exec -it infrastructure-postgres-1 psql -U stride -d stride_quest
  ```

---

### ⚙️ 4. Pôle Workers & Concurrence (`apps/api/src/raidWorker.mts` & RabbitMQ)
- **Périmètre** : Traitement asynchrone des lots GPS des défis collectifs, sous RabbitMQ et PostgreSQL. Il n'existe pas de dossier `apps/workers` : le worker est un second point d'entrée de `apps/api`.
- **Missions principales** :
  - Réclamer les lots GPS durables écrits par l'API dans PostgreSQL (`PgRaidQueue`, table `raid_jobs`) et publier leur identifiant dans la file RabbitMQ durable `raid.batches.v1` (variable `RAID_QUEUE_NAME`).
  - Consommer cette file et confirmer chaque lot dans PostgreSQL (`PgLiveRaids.confirm`), dans une transaction : pas de `SELECT` puis `UPDATE` applicatif sur le reste à atteindre.
  - Les clients connectés à `GET /api/raids/events` (SSE) sont prévenus par `NOTIFY raid_changed` ; aucun service WebSocket n'existe.
  - Démarrage local : `npm --prefix apps/api run build && npm --prefix apps/api run worker:raid`, avec `AMQP_URL` et `DATABASE_URL`, et `RAID_WORKER_ENABLED=true` côté API.
- **Prévu, pas encore écrit** : des services `ws` et `workers` dédiés, déclarés sous le profil `realtime` (dormant) de `infrastructure/deploy/vm1/compose.yml`. Redis est provisionné mais le code ne l'utilise pas.
- **`activity.completed`** : l'API le publie après chaque sortie, mais dans un publieur en mémoire (`apps/api/src/infrastructure/events/`) ; aucun consommateur ne le lit. Le format du message est dans `apps/api/src/infrastructure/events/README.md`.

---

### 🛡️ 5. Pôle Réseau & Infrastructure (`infrastructure/`)
- **Périmètre** : Architecture réseau 2 VM, Nginx, conteneurisation Docker et CI/CD.
- **Missions principales** :
  - Configuration du reverse proxy **Nginx** (routage HTTPS vers `apps/api`, flux SSE compris ; un routage WSS vers un futur service `apps/ws` reste à faire).
  - Mise en place des règles de pare-feu et d'isolation réseau (la VM 2 contenant PostgreSQL et Redis ne doit jamais être exposée publiquement).
  - Maintenance du `docker-compose.yml` local pour l'équipe.
  - Surveillance du pipeline GitHub Actions (`.github/workflows/ci.yml`).

---

## 2. Contrats d'Interfaces & Points de Liaison

| Donnée partagée | Fournisseur | Consommateur | Format / Liaison |
| :--- | :--- | :--- | :--- |
| **Fin de course** | `mobile-ionic` | `apps/api` | `POST /api/activities` (JSON GeoJSON) |
| **Événement d'effort** | `apps/api` | aucun (publieur en mémoire) | `activity.completed`, non transporté par RabbitMQ |
| **Lot GPS d'un défi collectif** | `apps/api` | `apps/api/src/raidWorker.mts` | Table PostgreSQL `raid_jobs`, puis file RabbitMQ `raid.batches.v1` (identifiant du lot) |
| **Tracé spatial** | `apps/api` | `database` | `GEOMETRY(LineString, 4326)` PostGIS |
| **Reste à atteindre d'un défi** | worker (`PgLiveRaids`) | `apps/api` / `mobile-ionic` | Transaction PostgreSQL, `NOTIFY raid_changed`, puis SSE `GET /api/raids/events` |

---

## 3. Workflow de Collaboration Git & Standards de Qualité

Pour préserver la stabilité du projet sur la branche partagée `develop`, chaque membre de l'équipe applique les règles suivantes :

### A. Nommage des branches
- Format : `<type>/<description-courte-en-minuscules>`
- Exemples :
  - `feat/api-auth-jwt`
  - `feat/raid-damage-worker`
  - `fix/gps-accuracy-filter`
  - `docs/architecture-update`

### B. Conventions de Commit (Conventional Commits en Français)
- Format : `<type>(<scope>): <description concise>`
- **Types valides** : `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`, `perf`.
- **Scopes habituels** : `mobile`, `api`, `gps`, `carte`, `db`, `infra`, `raid`, `worker`.
- Exemple : `feat(api): validation anti-triche des coordonnees gps`

### C. Checklist Obligatoire avant toute Pull Request
Avant de demander une revue de code à vos camarades :
1. ✅ **Exécuter les tests** : `npm test` doit afficher 100% de succès.
2. ✅ **Vérifier les linters** : `npm run lint` doit renvoyer 0 erreur.
3. ✅ **Vérifier la compilation** : `npm run build && npm run api:build` doit compiler sans erreur.
4. ✅ **Ne jamais commiter de secrets** (tokens Mapbox, clés privées, mots de passe de prod).
