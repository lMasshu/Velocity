# 📡 Référence Technique API REST & RabbitMQ — Stride Quest

Ce document spécifie les contrats d'API HTTP du microservice `apps/api` (Fastify 5) ainsi que le format des événements distribués via le message broker **RabbitMQ**.

---

## 1. Informations Générales

- **Serveur de développement** : `http://localhost:3000`
- **Format d'échange** : `application/json`
- **Authentification** : 
  - Actuellement via en-tête HTTP `x-player-id: <uuid>` (identifiant par défaut : `player-default-001`).
  - Prévu pour jeton Bearer JWT (`Authorization: Bearer <token>`).

---

## 2. Endpoints HTTP (REST)

### A. Diagnostic & Santé

#### `GET /health`
Vérifie la disponibilité du serveur HTTP.
- **Réponse (200 OK)** :
  ```json
  {
    "status": "ok",
    "service": "stride-quest-api",
    "timestamp": "2026-11-09T10:30:00.000Z"
  }
  ```

---

### B. Profil Joueur

#### `GET /api/players/me`
Récupère le profil du joueur actuellement identifié.
- **En-têtes** : `x-player-id: <uuid>`
- **Réponse (200 OK)** :
  ```json
  {
    "id": "player-default-001",
    "username": "Lucas_Run",
    "level": 2,
    "experience": 1400,
    "createdAt": "2026-01-01T00:00:00.000Z"
  }
  ```

#### `GET /api/players/:id`
Récupère le profil public d'un joueur par son identifiant unique.
- **Paramètres d'URL** : `:id` (UUID)
- **Réponse (200 OK)** : structure identique à `/api/players/me`.
- **Réponse (404 Not Found)** :
  ```json
  { "error": "Player not found" }
  ```
- Un compte banni ou suspendu donne la même réponse `404` qu’un joueur inconnu, et sa photo (`GET /api/players/:id/avatar`) aussi.

---

### C. Activités Sportives

#### `POST /api/activities`
Enregistre une activité terminée, vérifie l'anti-triche, calcule les points de progression gagnés (`xpEarned`), met à jour le joueur et publie l'événement `activity.completed` (voir la section 3).

- **En-têtes** : `x-player-id: <uuid>`, `Content-Type: application/json`
- **Corps de la requête (JSON)** :
  ```json
  {
    "activityType": "run",
    "startedAt": "2026-11-09T09:00:00.000Z",
    "endedAt": "2026-11-09T09:30:00.000Z",
    "durationSeconds": 1800,
    "distanceMeters": 5200,
    "elevationGainMeters": 45,
    "coordinates": [
      [2.3522, 48.8566],
      [2.3530, 48.8575],
      [2.3540, 48.8585]
    ]
  }
  ```
- **Validation Zod** :
  - `activityType` : `'walk' | 'run' | 'bike' | 'hike'` (obligatoire).
  - `startedAt` / `endedAt` : chaîne ISO-8601 valide.
  - `durationSeconds` / `distanceMeters` : entiers positifs ou nuls.
  - `elevationGainMeters` : positif ou nul (0 par défaut).
  - `coordinates` : tableau de paires `[longitude, latitude]`, longitude entre -180 et 180, latitude entre -90 et 90. Une valeur hors bornes donne `400`, comme un dénivelé négatif.

- **Réponse en cas de succès (201 Created)** :
  ```json
  {
    "activityId": "4a7b9c1d-1234-5678-9abc-def012345678",
    "xpEarned": 610,
    "newLevel": 2,
    "previousLevel": 1,
    "levelUp": true,
    "totalExperience": 1430,
    "distanceMeters": 5200,
    "durationSeconds": 1800
  }
  ```

- **Réponse en cas de rejet Anti-Triche (400 Bad Request)** :
  ```json
  {
    "error": "Anti-cheat validation failed: Excessive speed: 60.0 km/h exceeds maximum plausible limit of 35 km/h for run"
  }
  ```

---

#### `GET /api/activities/me`
Renvoie l'historique des dernières sorties enregistrées du joueur connecté.
- **En-têtes** : `x-player-id: <uuid>`
- **Réponse (200 OK)** :
  ```json
  {
    "activities": [
      {
        "id": "4a7b9c1d-1234-5678-9abc-def012345678",
        "playerId": "player-default-001",
        "activityType": "run",
        "startedAt": "2026-11-09T09:00:00.000Z",
        "endedAt": "2026-11-09T09:30:00.000Z",
        "distanceMeters": 5200,
        "durationSeconds": 1800,
        "elevationGainMeters": 45,
        "coordinates": [[2.3522, 48.8566], [2.3530, 48.8575]],
        "privacyRadiusMeters": 200,
        "createdAt": "2026-11-09T09:30:05.000Z"
      }
    ]
  }
  ```
- La liste garde le tracé (`coordinates`) mais jamais l'enregistrement brut (`recording`, un point par seconde) : il n'est renvoyé que par `GET /api/activities/:id`.
- `privacyRadiusMeters` : rayon, en mètres, à masquer aux amis autour du départ et de l'arrivée de la sortie (`0`, `100`, `200`, `500` ou `1000` ; `0` ne masque rien). Une nouvelle sortie, séance de montre comprise, part avec `200`. Le champ figure aussi dans `GET /api/activities/:id` et `GET /api/activities/me/summary`. Le rayon est enregistré mais pas encore appliqué : en attendant la protection de la carte (#120), les amis ne reçoivent aucune position.

#### `GET /api/activities/:id`
Récupère le détail complet d'une activité spécifique par son identifiant.
- **Paramètres d'URL** : `:id` (UUID)
- **Réponse (200 OK)** : objet `Activity`, `privacyRadiusMeters` compris, avec son enregistrement brut (`recording`) quand elle en a un, ce qui est le cas d'une sortie enregistrée par le téléphone. Le propriétaire reçoit toujours le tracé entier.

#### `PUT /api/activities/:id/privacy`
Change le rayon à masquer aux amis autour du départ et de l'arrivée d'une sortie du joueur connecté. Il est enregistré pour la protection de la carte à venir (#120) : d'ici là, les amis ne reçoivent ni tracé ni position, et l'application n'affiche pas ce réglage.
- **Paramètres d'URL** : `:id` (UUID)
- **Corps de la requête (JSON)** : `{ "privacyRadiusMeters": 500 }`, avec `0`, `100`, `200`, `500` ou `1000`. Aucun autre champ n'est accepté.
- **Réponse (200 OK)** : `{ "privacyRadiusMeters": 500 }`.
- **Erreurs** : `401` sans session ; `400` pour un identifiant ou un rayon invalide ; `404` `{ "error": "Sortie introuvable." }` pour une sortie inconnue comme pour celle d'un autre joueur.
- La réponse porte `Cache-Control: no-store`.

---

## 3. Bus d'Événements RabbitMQ

Après l'enregistrement d'une activité, `ActivityService` publie l'événement `activity.completed`. Ce bus vient de la conception d'origine : l'API branche aujourd'hui un publieur en mémoire et aucun consommateur n'existe (pas de dossier `apps/workers`). Les défis collectifs n'en dépendent pas : leur progression vient des lots GPS envoyés pendant la sortie (voir « Contrat des défis collectifs en direct »), et RabbitMQ n'y transporte que l'identifiant du lot.

### Routing Key : `activity.completed`

#### Format du message JSON (Payload) :
```json
{
  "activityId": "4a7b9c1d-1234-5678-9abc-def012345678",
  "playerId": "player-default-001",
  "activityType": "run",
  "distanceMeters": 5200,
  "durationSeconds": 1800,
  "elevationGainMeters": 45,
  "xpEarned": 610,
  "newLevel": 2,
  "timestamp": "2026-11-09T09:30:00.000Z"
}
```

### Traitement prévu par la conception d'origine (non implémenté) :
1. Recherche du ou des défis collectifs dont la zone géographique englobe le point de départ de l'activité.
2. Calcul de la contribution :
   - Contribution de base = distance parcourue en mètres $\times$ multiplicateur de vitesse.
   - Bonus de dénivelé = dénivelé positif ($D+$) $\times$ sensibilité du défi au relief.
3. Décrément atomique du reste à atteindre dans Redis :
   ```bash
   DECRBY raid:<raid_id>:hp <contribution>
   ```
4. Insertion de la ligne d'historique dans la table PostgreSQL `raid_damage_events`.
5. Publication de l'actualisation sur le canal Redis Pub/Sub pour diffusion en direct via le service WebSocket.

# Contrat des défis collectifs en direct

Les routes gardent le préfixe `/api/raids` et les champs leurs noms d’origine : seul le vocabulaire affiché a changé (#149).

- `GET /api/raids` (session requise) liste 30 défis collectifs au plus, du plus récent au plus ancien : en cours (`view=active`, par défaut) ou terminés (`view=recent`). `zones=0` omet la zone (`zone: null`). `region=<code>` limite la vue `recent` au défi national, aux événements du tableau de bord et à cette région ; `region=none` n’y garde aucun défi régional. `GET /api/raids/:raidId` renvoie un seul défi (`400` pour un identifiant invalide, `404` pour un défi inconnu ou pas encore ouvert).
- Chaque défi expose `id`, `name`, `status` (`active`, `completed`, `expired`, ou `settling` pour un défi de cycle échu dont le résultat attend le règlement), `scope` (`national`, `regional`, ou `null` pour un événement du tableau de bord), `regionCode` et `regionName` (défi régional), `opensAt`, `expiresAt`, `finishedAt`, `maxHealth` (objectif en points), `currentHealth` (reste à atteindre : la progression collective vaut `maxHealth - currentHealth`), `personalDamage` (contribution du joueur connecté), `runWeight`, `bikeWeight`, `swimWeight`, `elevationWeight`, `longitude`, `latitude`, `zone` (GeoJSON), `version` et `imageUrl` (`null` sans image téléversée). Le champ `description` n’existe plus : sans image, l’application affiche un visuel neutre selon la portée.
- Un défi de cycle porte le nom de son cycle : nom officiel de la région, ou « France » pour le défi national. L’API resynchronise ces noms à chaque démarrage (`installDefaults`), défis passés compris, et incrémente `version` des défis renommés. Un événement créé depuis le tableau de bord garde le nom saisi.

En mode worker, `POST /api/raids/batches/async` accepte le lot GPS authentifié et renvoie `202` avec `batchId` et `status`. `GET /api/raids/batches/:batchId` est limité au propriétaire et donne le reçu une fois confirmé. Un lot renvoyé avec le même contenu garde le même identifiant ; un conflit de contenu renvoie `409`. `GET /api/raids/events` signale l’invalidation d’un état ; les lectures HTTP donnent le reste à atteindre (`currentHealth`) et la version confirmés. RabbitMQ reçoit uniquement l’identifiant du lot. La route historique `/api/raids/batches` reste compatible avec l’ancien APK.

# Fil, classement et suggestions des amis

- `GET /api/friends/activities?limit=` (session requise ; 20 par défaut, 50 au plus, sinon `400`) renvoie `{ activities }` : les sorties des joueurs suivis, la plus récente en premier, sans tracé. Un compte privé n’y figure que s’il suit le lecteur en retour, et un joueur bloqué, dans un sens ou dans l’autre, n’y figure jamais. Ce filtre passe avant la limite.
- `GET /api/friends/:id/activities/:activityId` (session requise) renvoie `{ player, activity }` : le joueur public, avec les mêmes champs que les listes de joueurs, et le détail d’une de ses sorties. Les droits sont ceux du fil : abonné du joueur, ami réciproque si son compte est privé, et aucun blocage dans un sens ou dans l’autre. `activity` contient `id`, `activityType`, `startedAt`, `endedAt`, `durationSeconds`, `distanceMeters`, `elevationGainMeters`, `elapsedSeconds` (durée totale, pauses comprises), `origin` (`phone`, `watch` ou `simulation`), `deviceName` (marque de la montre d’origine, comme `Garmin` ou `Apple Watch`, sans le modèle ni le nom donné à l’appareil, qui peut contenir un prénom ; `null` sans montre ou pour une marque non reconnue), `xpEarned` (`null` si inconnu) et `series`. `series` découpe la sortie en portions, séparées par une pause ou une coupure GPS ; chaque point vaut `[secondes actives cumulées, mètres cumulés, altitude, vitesse en m/s, longitude, latitude]`, avec `null` pour une valeur inconnue (le temps d’un tracé sans horodatage, par exemple). Longitude et latitude valent toujours `null` : la carte reste réservée au propriétaire tant que le départ et l’arrivée ne sont pas protégés (#120). Le temps, la distance et l’altitude sont arrondis au dixième, la vitesse au centième ; statistiques et graphiques couvrent toute la sortie. Une sortie sans GPS donne `series: []`. Ni le tracé, ni l’enregistrement, ni le rayon de la sortie, ni la référence externe d’une séance importée ne sont renvoyés. Un identifiant invalide donne `400`. Son propre identifiant (lire `GET /api/activities/:id`), un joueur inconnu, banni, suspendu (sanction en cours), bloqué ou dont les sorties ne sont pas visibles, une sortie inconnue ou appartenant à un autre joueur donnent tous `404` avec le même corps `{ "error": "Sortie introuvable." }`. La réponse porte `Cache-Control: no-store`.
- `GET /api/friends/leaderboard?from=&to=` (session requise, période obligatoire, sinon `400`) classe le lecteur et les joueurs qu’il suit par distance sur `[from, to[`, avec les mêmes exclusions que le fil. À distance égale, le rang est partagé.
- `GET /api/friends/suggestions` (session requise) ne propose un compte privé que s’il suit déjà le lecteur : jamais par proximité, ni par « Suivi par ».
- Un compte banni ou suspendu n’apparaît plus pour les autres joueurs : ni dans ces listes, ni dans la recherche, les abonnés, abonnements et compteurs, les notifications de suivi (celles de jeu, sans auteur, restent visibles : voir Notifications) ou la boîte de réception (`GET /api/messages/inbox`). Le filtre passe avant la limite et rien n’est supprimé : tout revient à la levée de la sanction. `GET /api/friends/:id`, le détail d’une de ses sorties (`GET /api/friends/:id/activities/:activityId`, avec son propre corps `{ "error": "Sortie introuvable." }`) et les routes de conversation (`/api/friends/:id/messages` et son `read-state`) répondent `404`, comme pour un joueur inconnu ou bloqué.
- La boîte de réception renvoie `nextCursor` lorsqu’il reste une page. Passer ce jeton opaque dans `before` avec le même compte ; il reste valable pendant 24 h et ne dépend pas de la conversation qui terminait la page précédente. Un jeton invalide, expiré ou issu de l’ancien format UUID donne `400` : reprendre sans `before`. Les curseurs à l’intérieur d’une conversation restent des identifiants de messages.

# Accomplissements du joueur

- `GET /api/players/me/achievements` (session requise) renvoie `{ achievements, longestRunMeters }`. Chaque objectif inclut sa progression, son seuil, son bonus et son état (`locked`, `claimable`, `claimed`). Les paliers de course portent une famille et une rareté.
- `POST /api/players/me/achievements/:id/claim` (session requise, sans corps) renvoie `{ achievementId, claimedAt, xpAwarded, newlyClaimed }`. Au réessai, le même reçu est renvoyé avec `newlyClaimed: false`, sans nouveau crédit. Un trophée inconnu donne `404` ; un trophée verrouillé donne `409` (`ACHIEVEMENT_LOCKED`).
- `GET /api/players/me/featured-achievements` renvoie `{ featuredAchievements }`. `PUT` sur la même route remplace la sélection ordonnée (`{ achievementIds }`, zéro à trois identifiants distincts) et renvoie `{ achievementIds, featuredAchievements }`. Les familles de paliers utilisent leur `familyId`. Une sélection invalide renvoie `400` et un trophée verrouillé `409`. Récupérer les points de progression d’un trophée gagné n’est pas nécessaire pour l’épingler.
- `GET /api/friends/:id` renvoie aussi `featuredAchievements` aux visiteurs autorisés à voir le profil complet. Chaque médaille expose `id`, `name`, `rarity` et la `description` de son objectif. Pour une famille, `id` reste l’identifiant de la sélection et `tierId` identifie le meilleur palier débloqué, notamment pour afficher son icône.
- `GET /api/friends/:id/achievements` (session requise) renvoie la vitrine d’un autre joueur : `{ trophies, collectionSize, exploits }`. `trophies` ne liste que les trophées acquis, au meilleur palier de chaque famille, avec `id`, `name`, `description`, `rarity` et `sport` (`null` pour Toutes disciplines), de Légendaire à Commune puis par nom. `collectionSize` compte les cartes de la collection, une par famille de paliers. `exploits` contient `longestDistance` et `biggestClimb` (`{ sport, value }` en mètres sur une sortie, ou `null`), `bestWeeklyStreak` (meilleure série de semaines consécutives avec au moins une sortie) et `questsCompleted` (nombre de défis du jour réussis). La route est réservée aux abonnés du joueur, et à ses amis réciproques si son compte est privé : sinon `403`. Son propre identifiant (lire `/api/players/me/achievements`) ou un identifiant invalide donne `400` ; un joueur inconnu, banni, suspendu ou bloqué (dans un sens ou dans l’autre) donne `404`. La réponse n’expose ni progression, ni points de progression à récupérer, ni date d’obtention, et porte `Cache-Control: no-store`.
- Les distances et durées utilisent les valeurs enregistrées côté serveur. Les jours et mois de pratique sont comptés en UTC, et les semaines commencent le lundi en UTC ; les séries et la diversité mensuelle retiennent le meilleur résultat historique. Le semi-marathon est un palier propre à 21 100 m : les anciens reçus du 20 km restent valides.
- **Matinal du bitume** et **Marche digestive** utilisent l’heure de fin en `Europe/Paris` (heure d’été comprise). Le premier exige une course terminée avant 7 h ; le second une marche de 20 à 40 minutes actives terminée entre 18 h inclus et 22 h exclu. Les activités historiques avec une heure de fin comptent.

# Bibliothèque de parcours

- Chaque sortie GPS enregistrée (`POST /api/activities`) est rattachée au parcours du même sport qu’elle suit : départ et arrivée à moins de 200 m, distance à ±15 % et tracé à moins de 100 m (distance de Hausdorff). Sinon elle crée un parcours non publié. La natation et les sorties de moins de 1 km sont ignorées. Au démarrage, l’API rattache les sorties plus anciennes.
- Un parcours communautaire est publié dès que 3 joueurs différents l’ont fait. Aucun joueur n’est nommé : comptes privés compris, seuls les nombres de personnes et de passages sont exposés.
- Un itinéraire balisé importé d’OpenStreetMap (licence ODbL) est publié dès son enregistrement, sans aucun passage : `source` vaut alors `imported` et `name` donne le nom de l’itinéraire. `npm --prefix apps/api run routes:import` remplit la bibliothèque dans un rayon de 100 km autour d’Amiens (`--radius-km`, `--center`), écrit les GPX dans `.gpx-import/` et ne duplique rien au réimport (`import_ref`). Sur une base existante, appliquer `030_route_library_imports.sql`.
- `GET /api/routes?lat=…&lng=…&radiusKm=…&sport=…` (session requise) renvoie `{ routes }` : les parcours publiés dont le départ est dans le rayon (`2`, `5`, `10`, `25` ou `50` km, `10` par défaut), du plus proche au plus lointain, 50 au plus. `sport` est facultatif (tous les sports sauf `swim`). Chaque parcours expose `id`, `activityType`, `name` (`null` pour un parcours communautaire), `source` (`community` ou `imported`), `coordinates` (tracé simplifié, 400 points au plus), `distanceMeters`, `elevationGainMeters` et `medianDurationSeconds` (médianes des passages), `isLoop`, `playerCount`, `completionCount`, `difficulty` (`easy`, `medium`, `hard`) et `distanceFromOriginMeters`. Une position, un rayon ou un sport invalide donne `400`.
- `GET /api/routes/:id` (session requise) renvoie la fiche d’un parcours publié, avec les mêmes champs sans `distanceFromOriginMeters` ; un parcours inconnu ou non publié donne `404`.

# Notifications

- `GET /api/notifications?limit=…` (session requise) renvoie `{ notifications, unreadCount }`, la plus récente en premier (30 par défaut, 50 au plus). `unreadCount` compte toutes les non lues visibles, au-delà de la page. `PUT /api/notifications/read-state` avec `{ ids?, read }` marque lues ou non lues ses propres notifications visibles (toutes sans `ids`) et renvoie le nouveau `unreadCount`. Seul le suivi d’un auteur banni ou suspendu est masqué : voir plus bas.
- Chaque notification expose `id`, `type`, `createdAt` et `read`. Un suivi (`follow`) ajoute `actor` (`id`, `username`, `level`, `avatarUrl`) et `followingBack`. Un événement de jeu n’a pas d’auteur et ajoute `data` :
  - `raid_started` : `{ raidId, bossName, national }`. Il est envoyé à l’ouverture d’un cycle de défis collectifs : à tous les joueurs pour le défi national, et pour un défi régional aux joueurs dont la dernière sortie GPS est partie de la région. Un défi recréé après sa fin n’est pas annoncé.
  - `raid_defeated` : `{ raidId, bossName, xp }`. Chaque joueur crédité de la récompense de l’objectif collectif atteint le reçoit, dans la transaction qui crédite ses points de progression (`xp`).
  - `quest_completed` : `{ questId, xp, trophies }`. Il est envoyé quand un défi du jour est validé, par preuve GPS ou par une nage importée. `trophies` liste les trophées (`id`, `name`) dont le défi du jour a atteint l’objectif.
  - `achievement` : `{ trophy: { id, name } }`. Il est envoyé quand une sortie enregistrée ou une première contribution à un défi collectif atteint l’objectif d’un trophée. Le trophée reste à réclamer depuis le profil.
- `bossName` garde le nom du défi collectif au moment de l’envoi, mais l’application ne l’affiche plus : elle montre « Un nouveau défi collectif national commence ! », « Un nouveau défi collectif commence dans ta région ! » ou « Objectif collectif atteint ! », suivi des points gagnés. Le nom d’un trophée (`trophy.name`, `trophies[].name`) est figé à l’envoi, mais `GET /api/notifications` le remplace par le nom actuel du catalogue, relu par identifiant (`withCurrentTrophyNames`, ancien palier du 20 km compris) ; un identifiant absent du catalogue garde le nom stocké. Renommer un trophée ne demande donc aucune migration.
- Un même événement (défi collectif, défi du jour, trophée) ne notifie qu’une fois par joueur, même rejoué. Une notification qui ne peut pas être enregistrée ne fait jamais échouer la sortie ou le défi du jour qui la déclenche.
- Le suivi d’un auteur banni ou suspendu est masqué, pastille comprise : il n’est ni listé (filtre avant la limite), ni compté dans `unreadCount`, ni modifié par `read-state`, même nommé dans `ids`, et revient dans le même état à la levée de la sanction. Un événement de jeu n’a pas d’auteur : il n’est jamais masqué.
## Notifications push Android

Disponible sur une API avec `FCM_PROJECT_ID` configuré. Ces routes ne modifient pas les notifications internes ou leur état de lecture.

| Route | Contrat |
| --- | --- |
| `GET /api/push/preferences` | JWT ; renvoie `messages`, `quests`, `raids` et `messageSender`, booléens initialement désactivés. |
| `PATCH /api/push/preferences` | JWT ; applique les seules préférences fournies. `messageSender` autorise l’ajout du nom de l’expéditeur au titre du push d’un message privé. |
| `PUT /api/push/installations/:installationId` | JWT ; reçoit `secret` (64 hexadécimaux), `token`, `channels`, `bindingId` (génération attendue, `null` à la première inscription) et `nextBindingId` (génération voulue, stable durant un renouvellement). Renvoie `bindingId` ou `409` si l’association n’est plus valide. |
| `DELETE /api/push/installations/:installationId` | JWT et preuve de l’installation ; retire uniquement la génération courante du compte. Corps : `secret`, `bindingId`, `replacementId`. |
| `POST /api/push/installations/:installationId/revoke` | Même preuve et même corps ; autorise uniquement la révocation de la génération fournie sans JWT, pour la déconnexion hors ligne. |
| `POST /api/push/installations/:installationId/rotate` | Corps : `secret`, `bindingId`, `token`. Renouvelle le jeton de cette génération sans changer de compte ni de droits. |
| `GET /api/push/events/:eventId/target` | JWT ; renvoie `{ category: "messages", peerId }`, `{ category: "raids", raidId }` ou `{ category: "quests" }`. Un défi collectif indisponible bascule vers Défis. Un événement absent, d’un autre compte ou une conversation désormais inaccessible renvoie `404`. |
