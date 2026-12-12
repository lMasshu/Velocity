# 📡 Référence Technique API REST — Stride Quest

Ce document spécifie les contrats d'API HTTP du microservice `apps/api` (Fastify 5) ainsi que le format de l'événement `activity.completed` (aujourd'hui publié en mémoire seulement).

---

## 1. Informations Générales

- **Serveur de développement** : `http://localhost:3000`
- **Format d'échange** : `application/json`
- **Authentification** : jeton JWT (HS256, valable 7 jours) émis par `POST /api/auth/register`, `POST /api/auth/login`, la connexion Google ou une clé d'accès (section D), à envoyer dans l'en-tête `Authorization: Bearer <jeton>`. Le joueur est toujours celui du jeton : aucune route ne lit un identifiant de joueur dans un en-tête. Sans jeton valide, une route protégée répond `401` `{ "error": "Authentification requise" }` ; un compte banni ou suspendu reçoit `403` avec le détail de la sanction. Les routes marquées « session requise » ci-dessous utilisent ce contrôle ; les autres sont publiques (`/health`, `/`, `/api/auth/*`, `/api/players/:id`, `/api/players/:id/avatar`, `/api/raids/:raidId/image`, `/api/strava/callback`, `/api/privacy/configuration`).

---

## 2. Endpoints HTTP (REST)

### A. Diagnostic & Santé

#### `GET /health`
Vérifie la disponibilité du serveur HTTP.
- **Réponse (200 OK)** :
  ```json
  {
    "status": "ok",
    "service": "velocity-api",
    "timestamp": "2026-11-09T10:30:00.000Z"
  }
  ```

---

### B. Profil Joueur

#### `GET /api/players/me`
Récupère le profil du joueur actuellement identifié.
- **En-têtes** : `Authorization: Bearer <jeton>`
- `teamName` est présent lorsque le joueur appartient à une équipe.
- **Réponse (200 OK)** :
  ```json
  {
    "id": "9d2f6c1a-3b7e-4a58-8c10-5e4f7a2b9d31",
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
Enregistre une activité terminée, vérifie l'anti-triche, calcule les points de progression gagnés (`xpEarned`), met à jour le joueur et publie l'événement `activity.completed` dans un publieur en mémoire (voir la section 3).

- **En-têtes** : `Authorization: Bearer <jeton>`, `Content-Type: application/json`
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
  - `activityType` : `walk`, `run`, `trail`, `bike`, `mtb`, `hike`, `swim` ou `cross-country-ski` (obligatoire).
  - Champs facultatifs : `clientActivityId` (UUID, dédoublonnage des envois hors ligne), `recording` (enregistrement brut, voir `recordingSchema.ts`) et `external` (`source` `health-connect` ou `apple-health`, `id`, `deviceName`) pour une séance importée.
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
- **En-têtes** : `Authorization: Bearer <jeton>`
- **Réponse (200 OK)** :
  ```json
  {
    "activities": [
      {
        "id": "4a7b9c1d-1234-5678-9abc-def012345678",
        "playerId": "9d2f6c1a-3b7e-4a58-8c10-5e4f7a2b9d31",
        "activityType": "run",
        "startedAt": "2026-11-09T09:00:00.000Z",
        "endedAt": "2026-11-09T09:30:00.000Z",
        "distanceMeters": 5200,
        "durationSeconds": 1800,
        "elevationGainMeters": 45,
        "coordinates": [[2.3522, 48.8566], [2.3530, 48.8575]],
        "createdAt": "2026-11-09T09:30:05.000Z"
      }
    ]
  }
  ```
- La liste garde le tracé (`coordinates`) mais jamais l'enregistrement brut (`recording`, un point par seconde) : il n'est renvoyé que par `GET /api/activities/:id`.

#### `GET /api/activities/:id`
Récupère le détail complet d'une activité spécifique par son identifiant.
- **Paramètres d'URL** : `:id` (UUID)
- **Réponse (200 OK)** : objet `Activity`, avec son enregistrement brut (`recording`) quand elle en a un, ce qui est le cas d'une sortie enregistrée par le téléphone. Le propriétaire reçoit toujours le tracé entier.
- `followerTrace` : ce que ses abonnés voient de la carte de cette sortie, d'après son [réglage de la carte des sorties](#carte-des-sorties-120). `null` si sa carte leur est cachée ; sinon les morceaux du tracé hors des zones masquées, chacun une liste de `[longitude, latitude]` arrondies à six décimales, ou `[]` quand rien n'en reste visible.
- `libraryPublication` : publication de la sortie dans la [bibliothèque de parcours](#bibliothèque-de-parcours) (#203). `{ state: "unavailable" }` pour une sortie qui ne peut pas devenir un parcours (sans tracé GPS, moins de 1 km ou natation), `{ state: "available" }`, ou `{ state: "published", routeId, name, shown }`, où `shown` est faux quand il ne reste pas 200 m visibles avec le rayon actuel de la carte du joueur (le parcours n’est alors ni listé ni ouvert).

#### Carte des sorties (#120)

Le profil du joueur connecté (`GET /api/players/me`) porte `trackVisibility` (`owner` par défaut : carte réservée au joueur ; `followers` : montrée à ses abonnés, à ses seuls amis réciproques si son compte est privé) et `trackMaskMeters` (`200` par défaut). Le réglage vaut pour toutes ses sorties, anciennes comprises, et l'API l'applique à chaque lecture : le fil (`trace`), le détail d'une sortie d'ami (positions de `series`) et l'aperçu du propriétaire (`followerTrace`).

- Autour du départ et de l'arrivée, un disque de rayon `trackMaskMeters` est retiré, son centre décalé d'une distance comprise entre le quart et la moitié de ce rayon (#210). Le décalage est un champ continu tiré d'une graine propre au joueur (jamais renvoyée) : une valeur à chaque nœud d'une grille d'environ 2 km, interpolée entre les nœuds. Il ne change pas d'une sortie à l'autre au même endroit, sinon la moyenne de quelques sorties désignerait le centre, et varie peu entre deux départs voisins. Le tracé disparaît donc entre la moitié et une fois et demie de `trackMaskMeters` du vrai départ selon la direction, environ `trackMaskMeters` en moyenne, et aucun point visible n'est à moins de la moitié de `trackMaskMeters` du vrai départ ou de la vraie arrivée. Les bouts visibles de deux ou trois sorties laissent retrouver le cercle, mais pas le départ : il est à une distance du quart à la moitié du rayon de son centre, dans une direction inconnue. Avant #210, le disque mesurait 2 fois `trackMaskMeters` et son centre était décalé de la moitié du rayon au rayon entier.
- Tout passage dans un de ces disques est retiré aussi, au milieu de la sortie compris ; le tracé est coupé exactement au bord. Un morceau visible de moins de 100 m est retiré lui aussi (un tracé qui longe le bord d'un disque en laisserait des tirets), sans compter son temps ni sa distance dans la série.
- Moins de 200 m visibles : l'abonné ne reçoit aucune position, comme si la carte était cachée.
- `0` ne masque rien. Les totaux (distance, durée, dénivelé) restent ceux de toute la sortie.
- Limites connues : la distance totale moins la partie visible donne la longueur cachée, et un départ public connu tout près révèle à peu près le décalage de ce joueur autour de ce point.
- Le rayon vaut aussi pour les parcours communautaires créés par ses sorties et ceux qu’il a partagés masqués (#213), 200 m au moins, que sa carte soit montrée ou cachée : chaque `PUT /api/players/me/track-privacy` recalcule leur tracé public avant de répondre (voir [Bibliothèque de parcours](#bibliothèque-de-parcours)). Un échec de ce recalcul ne refuse pas le réglage : le démarrage suivant de l’API le reprend. Un parcours partagé en entier (« Aucun ») le reste.

### D. Authentification (`/api/auth/*`)

Routes sans session, limitées en débit (`AUTH_RATE_LIMIT_PER_MINUTE`, 10 par minute par défaut). Une connexion réussie renvoie `{ token, player }` : `token` est le jeton JWT à placer dans `Authorization: Bearer <jeton>`, `player` le profil du joueur. Un compte banni ou suspendu reçoit `403` avec le détail de la sanction.

| Route | Corps | Réponse |
| --- | --- | --- |
| `POST /api/auth/register` | `email`, `password` (12 caractères au moins, majuscule, minuscule, chiffre et caractère spécial), `username` (3 à 40 caractères : lettres, chiffres, `_ . -`) | `201` avec la session ; `409` si l'e-mail ou le pseudo est pris ; `400` si un champ est invalide. |
| `POST /api/auth/login` | `email`, `password` | `200` avec la session ; `401` pour des identifiants incorrects. |
| `POST /api/auth/password/forgot` | `email` | `202` `{ message: "Si un compte existe pour cette adresse, un e-mail vient d’être envoyé." }`, que l’adresse ait un compte ou non ; `400` adresse invalide ; `503` si l’envoi n’est pas configuré. |
| `POST /api/auth/password/reset` | `token` (reçu par e-mail), `password` (même politique qu’à l’inscription) | `204` : mot de passe changé et sessions fermées ; `400` `INVALID_RESET_TOKEN` si le lien est inconnu, expiré, déjà utilisé ou remplacé ; `400` si le mot de passe ne respecte pas la politique ; `503` si l’envoi n’est pas configuré. |
| `POST /api/auth/google` | `idToken` (jeton Google vérifié via Auth0) | `200` avec la session ; `503` si la connexion Google n'est pas configurée ; `401` jeton invalide ; `409` `GOOGLE_LINK_REQUIRED` si l'e-mail existe déjà avec un autre mode de connexion. |
| `POST /api/auth/google/native/options` | aucun | `{ attemptId, nonce }` : défi à usage unique pour la connexion Google native Android. Route présente seulement si la connexion native est configurée. |
| `POST /api/auth/google/native` | `attemptId`, `idToken` (lié au `nonce`) | Session et `created` ; `401` preuve invalide ou expirée. Même condition de présence. |
| `POST /api/auth/google/link/options` | aucun ; session requise | `{ attemptId, nonce }` pour associer Google à un compte connecté. Même condition de présence. |
| `POST /api/auth/google/link` | `idToken`, `password`, `attemptId` (facultatif, pour le mode natif) ; session requise | Profil à jour ; `403` si la confirmation échoue ; `409` si l'identité Google est déjà liée. |
| `POST /api/auth/passkeys/login/options` | aucun | `{ attemptId, publicKey }` (WebAuthn). Routes de clés d'accès présentes seulement si les clés d'accès sont configurées. |
| `POST /api/auth/passkeys/login/verify` | `attemptId`, `credential` (assertion WebAuthn) | Session ; `401` preuve invalide ou expirée. |

**Mot de passe oublié.** La demande est traitée après la réponse, qui ne dit jamais si l’adresse a un compte, ni par son contenu ni par sa durée. Un e-mail part seulement vers un compte actif qui a un mot de passe : rien pour une adresse inconnue, un compte uniquement Google ou un compte banni ou suspendu. Le lien `<PASSWORD_RESET_WEB_ORIGIN>/reinitialiser-mot-de-passe#jeton=<jeton>` porte 32 octets aléatoires (base64url, 43 caractères) dans le fragment, qui n’atteint ni les journaux HTTP ni l’en-tête `Referer`. La table `password_reset_tokens` n’en garde que l’empreinte SHA-256, avec son expiration (30 minutes) et sa date d’utilisation. Un nouveau lien expire les précédents du compte : seul le dernier fonctionne. En plus de la limite par adresse IP, un compte reçoit au plus 3 liens par heure ; au-delà, la réponse reste `202` sans envoi. La réinitialisation marque le lien utilisé, remplace le mot de passe et incrémente `players.session_version`, en une transaction : chaque jeton de session porte cette version (`sv`), et `authenticate` refuse en `401` « Session expirée, reconnecte-toi. » un jeton dont la version ne correspond plus. Les jetons émis avant cette version valent 0. L’envoi passe par SMTP si `SMTP_HOST` est renseigné (avec `SMTP_PORT` 465 ou 587, `SMTP_USER` et `SMTP_PASSWORD`, TLS obligatoire), sinon par Resend (`RESEND_API_KEY`), ou par Mailpit en recette locale ; l’adresse et le lien viennent de `PASSWORD_RESET_WEB_ORIGIN` et `PASSWORD_RESET_MAIL_FROM`. Le courriel RGPD de recette utilise le même transport. Sur une base existante, appliquer `042_mot_de_passe_oublie.sql` avant de relancer l’API.

### E. Profil et compte (`/api/players/me/*`, blocages et signalements)

Toutes ces routes exigent une session, sauf `GET /api/players/:id` et `GET /api/players/:id/avatar` (profil et photo publics, `404` pour un compte inconnu, banni ou suspendu).

| Route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `PUT /api/players/me/visibility` | `{ accountVisibility: "public" \| "private" }` | Profil à jour ; `400` pour une valeur inconnue. |
| `PUT /api/players/me/track-privacy` | `{ visibility: "owner" \| "followers", maskMeters }`, `maskMeters` parmi `0`, `50`, `100`, `200`, `500` et `1000` ; les deux champs sont obligatoires, aucun autre n'est accepté | Profil à jour, avec `trackVisibility` et `trackMaskMeters` ; `400` sinon. Réponse en `Cache-Control: no-store`. Voir [Carte des sorties](#carte-des-sorties-120). |
| `PUT /api/players/me/read-receipts` | `{ readReceipts: boolean }`, aucun autre champ | Profil à jour, avec `readReceipts` (#222) ; `400` sinon. Voir le « Vu » dans [Fil, classement et suggestions des amis](#fil-classement-et-suggestions-des-amis). Le même réglage commande « en train d’écrire » : coupé, le joueur n’envoie ni ne reçoit plus ce signal, en 1 à 1 comme en groupe (voir [Messagerie en temps réel](#messagerie-en-temps-réel)). |
| `PUT /api/players/me/practiced-sport` | `{ practicedSport }` : un sport pratiqué, ou `null` pour l'effacer | Profil à jour ; `400` pour un sport inconnu. |
| `PUT /api/players/me/avatar` | `{ image }` : data URL `data:image/...;base64,...` (256 Ko au plus) | `{ avatarUrl }` ; `400` pour une image refusée. Limité à 20 requêtes par minute. |
| `DELETE /api/players/me/avatar` | aucun | `{ avatarUrl: null }`. |
| `GET /api/players/me/blocked` | aucun | `{ players }` : les joueurs que le compte a bloqués. |
| `POST /api/players/:id/block` | `:id` (UUID) | `204` ; `400` pour son propre identifiant ; `404` pour un joueur inconnu. |
| `DELETE /api/players/:id/block` | `:id` (UUID) | `204`. |
| `POST /api/players/:id/reports` | `{ reason, message? }`, `reason` parmi `harassment`, `hate`, `inappropriate`, `impersonation`, `spam`, `cheating`, `other` ; `message` de longueur limitée | `201` `{ reported: true }` ; `400` si invalide ; `404` pour un joueur inconnu. Limité à 10 par heure. |
| `GET /api/players/me/passkeys` | aucun | Liste des clés d'accès du compte. |
| `POST /api/players/me/passkeys/options` | aucun | `{ attemptId, publicKey }` pour enregistrer une clé. |
| `POST /api/players/me/passkeys/verify` | `attemptId`, `credential` (attestation WebAuthn) | `204` ; `400` si la demande est expirée ou invalide. |
| `DELETE /api/players/me/passkeys/:id` | `:id` : identifiant de la clé | `204` ; `409` si c'est la dernière méthode de connexion ; `404` si la clé est inconnue. |

Les trois routes de gestion des clés d'accès (`options`, `verify`, `DELETE`) exigent une connexion de moins de 5 minutes, sinon `403` `RECENT_SIGN_IN_REQUIRED`.

Les routes d'amis, de messages, de trophées, de récompenses, de notifications, d'équipes et de duels sont décrites plus bas. Restent à citer ici, sans description détaillée : `GET /api/players?q=&limit=` (recherche de joueurs), `GET /api/friends`, `PUT /api/friends/:id` (suivre, `204`), `DELETE /api/friends/:id` (ne plus suivre, `204`), `GET /api/messages/unread-count` (`{ unreadCount }`), `GET /api/activities/me/summary?from=&to=` et `GET /api/activities/:id/gpx` (export GPX du propriétaire, `422` sans tracé).

### F. Défis du jour (`/api/quests/*`)

Session requise. Un joueur n'a qu'un défi du jour par jour (jour calculé par `questDay`).

| Route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `GET /api/quests/offers?sport=` | `sport` parmi les sports d'activité (`run` par défaut) | `{ day, offers }` : les défis proposés selon le niveau du joueur ; `400` pour un sport invalide. |
| `GET /api/quests/today` | aucun | `{ quest }` : le défi du jour, ou `null`. |
| `POST /api/quests/today` | `{ goal, seconds, origin?, sport? }` ; `goal` vaut `{ type: "distance" \| "swim", meters }`, `{ type: "loop", checkpoints }` ou `{ type: "poi", checkpoints }` ; `seconds` entre 300 et 14 400 | `201` `{ quest }` ; `409` si un défi est déjà en cours ou réussi ; `422` si l'objectif ne correspond pas à l'offre du jour. |
| `PUT /api/quests/today` | `{ id, status: "abandoned" }` ou `{ id, status: "completed", day?, fixes }` (positions GPS de preuve, 15 000 au plus ; corps de 2 Mo au plus) | `{ quest }` ; `404` pour un défi inconnu ; `422` si l'objectif GPS n'est pas validé dans le délai ; `409` si la tentative n'est plus active. |

### G. Coach (`/api/coach/*`)

Session requise. Le rapport est généré par le service Ollama configuré.

| Route | Corps | Réponse |
| --- | --- | --- |
| `GET /api/coach/settings` | aucun | Réglages du coach du joueur. |
| `PUT /api/coach/settings` | `coachEnabled?` (booléen), `coachGoalText?` (texte limité, ou `null`), `coachRaceDate?` (`AAAA-MM-JJ`, ou `null`) | Réglages à jour ; `400` pour un objectif trop long ou une date invalide. |
| `GET /api/coach/weekly-report` | aucun | Rapport hebdomadaire ; `503` avec `serviceUnavailable: true` si Ollama est injoignable ; `500` pour une autre erreur de génération. |

### H. Défis collectifs : routes complémentaires

Le contrat des défis collectifs est détaillé plus bas (« Contrat des défis collectifs en direct »). Routes à connaître en plus de `GET /api/raids` :

| Route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `POST /api/raids/region` | `{ longitude, latitude }` ; session requise | `{ regionCode }` : code de la région contenant le point, ou `null` ; `400` pour des coordonnées invalides. |
| `POST /api/raids/batches` | Lot GPS : `recordingId` (UUID), `sport` (`run`, `bike` ou `swim`), `sequence`, `samples` (1 à 30 points `recordedAt`, `latitude`, `longitude`, `accuracyM`, `altitudeM?`, `period`) ; session requise | Reçu du lot ; `400` si invalide ; `409` si la séquence ou le contenu est incompatible. |
| `POST /api/raids/batches/async` | Même lot | `202` `{ batchId, status }` quand `RAID_WORKER_ENABLED=true`. |
| `GET /api/raids/batches/:batchId` | session requise, propriétaire du lot | Reçu une fois le lot confirmé. |
| `GET /api/raids/events` | session requise | Flux SSE : le message `raids` invite à relire les défis. |
| `GET /api/raids/:raidId/image` | sans session | Image téléversée du défi ; `404` sans image. |

### I. Strava (`/api/strava/*`)

| Route | Auth | Réponse |
| --- | --- | --- |
| `GET /api/strava/connection` | session | `{ available, athleteId }` : `available` indique si l'intégration est configurée, `athleteId` vaut `null` sans liaison. |
| `POST /api/strava/authorize` | session | `{ url }` : adresse d'autorisation Strava ; `503` si Strava est indisponible. |
| `GET /api/strava/callback?state=&code=&scope=` | aucune (appelée par Strava) | Redirection vers l'application avec `?strava=connected` ou `?strava=failed`. Sans le droit `activity:write` dans `scope`, la liaison échoue. |
| `DELETE /api/strava/connection` | session | `204` ; `503` si Strava est indisponible. |

`GET /api/activities/:id/strava-export` (état) et `POST /api/activities/:id/strava-export` (demande d'export) concernent une sortie du joueur connecté : `404` pour une sortie inconnue ou d'un autre joueur, `422` sans tracé GPS exportable, `503` si Strava est indisponible.

### J. Confidentialité (`/api/privacy/*`)

Droits des personnes (accès, effacement, etc.). Les réponses portent `Cache-Control: no-store`.

| Route | Auth | Corps ou paramètres | Réponse |
| --- | --- | --- | --- |
| `GET /api/privacy/configuration` | aucune | aucun | `{ enabled, contact, pilot, webOrigin }`. Les routes suivantes n'existent que si `enabled` vaut `true`. |
| `GET /api/privacy/requests` | session | aucun | Demandes du joueur. |
| `POST /api/privacy/requests` | session | `{ kind, detail? }`, `kind` parmi `access`, `rectification`, `erasure`, `restriction`, `objection`, `portability`, `withdrawal` ; `detail` de 2000 caractères au plus | Demande créée ; `409` si une demande de ce type est déjà ouverte ; `403` hors comptes de test en mode pilote ; `503` si le courriel de confirmation n'a pas pu partir (effacement). Limité à 10 par heure. |
| `POST /api/privacy/requests/confirmation` | session | `{ token }` (43 caractères, reçu par courriel) | `204` ; `400` si le lien est invalide ou expiré. |
| `POST /api/privacy/requests/:id/supplement` | session | `{ message }` (2000 caractères au plus) | `204` ; `404` si aucun complément n'est attendu. |
| `GET /api/privacy/requests/:id/export` | session | `:id` (UUID) | Fichier JSON `velocity-donnees.json` ; `404` si l'export est introuvable ou expiré. |
| `GET /api/admin/privacy/requests` | session de l'équipe RGPD | aucun | Demandes à traiter ; `403` hors équipe RGPD. |
| `POST /api/admin/privacy/requests/:id` | session de l'équipe RGPD | `{ decision, message, exportedJson? }`, `decision` parmi `needs_information`, `extended`, `completed`, `refused`, `erasing` | Décision enregistrée ; `400` si le JSON exporté est invalide. |

### K. Administration (`/api/admin/*`)

Toutes ces routes exigent une session d'administrateur (`403` sinon, `503` si l'administration n'est pas configurée). Elles sont appelées par le tableau de bord PHP (`apps/admin-dashboard`), dont la conception est dans `docs/superpowers/specs/2026-12-03-admin-dashboard-design.md`.

| Route | Rôle |
| --- | --- |
| `GET /api/admin/me` | Identité de l'administrateur connecté. |
| `GET /api/admin/stats/overview?range=` | Statistiques générales (`7d`, `30d` ou `90d`). |
| `GET /api/admin/stats/rpg` | Statistiques de jeu. |
| `GET /api/admin/stats/health` | Indicateurs de santé du service. |
| `GET /api/admin/reports` | Signalements, filtrables par `status` et `reason`. |
| `PATCH /api/admin/reports/:id` | Change l'état d'un signalement (`status`, `note?`). |
| `GET /api/admin/accounts` | Comptes (`q`, `status`, `limit` jusqu'à 100). |
| `POST /api/admin/accounts/:id/moderation` | Sanction : `{ action: "warn" \| "suspend" \| "ban" \| "reactivate", reason, durationHours? }`. |
| `GET /api/admin/suspects` | Comptes à vérifier (soupçons d'anti-triche). |
| `GET /api/admin/raids` | Défis collectifs et événements. |
| `POST /api/admin/raids` | Crée un événement (image facultative, corps de 2 Mo au plus). |
| `PATCH /api/admin/raids/:id` | Modifie un défi collectif. |
| `PUT /api/admin/raids/:id/image` et `DELETE /api/admin/raids/:id/image` | Ajoute ou retire l'illustration. |
| `PATCH /api/admin/raid-cycles/:code` | Modifie un cycle de défis (national ou régional). |
| `GET /api/admin/routes?limit=` | Parcours publiés par les joueurs (#203), les plus récents d'abord : nom, sport, distance, date, `shown` et auteur (`id`, `username`, `accountStatus`, `restricted` quand sa sanction cache le parcours aux joueurs). |
| `DELETE /api/admin/routes/:id` | Retire un parcours publié (`204`, `404` s'il n'existe plus) et l'inscrit au journal (`route.removed`, avec son nom et son auteur). |
| `GET /api/admin/audit-logs` | Journal des actions d'administration. |
| `GET /api/admin/privacy/requests`, `POST /api/admin/privacy/requests/:id` | Voir la section Confidentialité. |

---

## 3. Événement `activity.completed` (publieur en mémoire)

Après l'enregistrement d'une activité, `ActivityService` publie l'événement `activity.completed`. L'API branche aujourd'hui uniquement un publieur en mémoire (`apps/api/src/infrastructure/events/inMemoryEventPublisher.ts`) : l'événement n'est envoyé ni à RabbitMQ ni à Redis, et aucun consommateur n'existe (pas de dossier `apps/workers`). Le format ci-dessous est celui de la conception d'origine. Les défis collectifs n'en dépendent pas : leur progression vient des lots GPS envoyés pendant la sortie (voir « Contrat des défis collectifs en direct »). Le seul usage réel de RabbitMQ est la file `raid.batches.v1` du worker `apps/api/src/raidWorker.mts`, qui ne transporte que l'identifiant du lot, écrit d'abord dans PostgreSQL (`PgRaidQueue`).

### Clé de routage : `activity.completed`

#### Format du message JSON (Payload) :
```json
{
  "activityId": "4a7b9c1d-1234-5678-9abc-def012345678",
  "playerId": "9d2f6c1a-3b7e-4a58-8c10-5e4f7a2b9d31",
  "activityType": "run",
  "distanceMeters": 5200,
  "durationSeconds": 1800,
  "elevationGainMeters": 45,
  "xpEarned": 610,
  "newLevel": 2,
  "timestamp": "2026-11-09T09:30:00.000Z"
}
```

### Traitement prévu par la conception d'origine (non implémenté, abandonné au profit des lots GPS) :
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

- `GET /api/friends/activities?limit=` (session requise ; 20 par défaut, 50 au plus, sinon `400`) renvoie `{ activities }` : les sorties des joueurs suivis, la plus récente en premier. `trace` porte la vignette de la sortie quand le joueur montre sa carte : morceaux de `[longitude, latitude]` hors des zones masquées, le tracé étant allégé à 200 points avant le masquage (voir [Carte des sorties](#carte-des-sorties-120)) ; `null` sinon, sans GPS ou sous 200 m visibles. Un compte privé n’y figure que s’il suit le lecteur en retour, et un joueur bloqué, dans un sens ou dans l’autre, n’y figure jamais. Ce filtre passe avant la limite.
- `GET /api/friends/:id/activities/:activityId` (session requise) renvoie `{ player, activity }` : le joueur public, avec les mêmes champs que les listes de joueurs, et le détail d’une de ses sorties. Les droits sont ceux du fil : abonné du joueur, ami réciproque si son compte est privé, et aucun blocage dans un sens ou dans l’autre. `activity` contient `id`, `activityType`, `startedAt`, `endedAt`, `durationSeconds`, `distanceMeters`, `elevationGainMeters`, `elapsedSeconds` (durée totale, pauses comprises), `origin` (`phone`, `watch` ou `simulation`), `deviceName` (marque de la montre d’origine, comme `Garmin` ou `Apple Watch`, sans le modèle ni le nom donné à l’appareil, qui peut contenir un prénom ; `null` sans montre ou pour une marque non reconnue), `xpEarned` (`null` si inconnu) et `series`. `series` découpe la sortie en portions, séparées par une pause ou une coupure GPS ; chaque point vaut `[secondes actives cumulées, mètres cumulés, altitude, vitesse en m/s, longitude, latitude]`, avec `null` pour une valeur inconnue (le temps d’un tracé sans horodatage, par exemple). Si le joueur cache sa carte (réglage par défaut), longitude et latitude valent toujours `null` et la série couvre toute la sortie. S’il la montre, la série ne garde que les points hors des zones masquées (voir [Carte des sorties](#carte-des-sorties-120)), avec leurs positions : le temps et la distance repartent de zéro au premier point visible et ne comptent que la partie visible, une partie cachée valant une pause, pour que la distance cumulée ne révèle pas la longueur masquée. Sous 200 m visibles, la série entière revient sans positions. Le temps, la distance et l’altitude sont arrondis au dixième, la vitesse au centième, les positions à six décimales. Une sortie sans GPS donne `series: []`. Ni le tracé, ni l’enregistrement, ni le réglage ou la graine du masquage, ni la référence externe d’une séance importée ne sont renvoyés. Un identifiant invalide donne `400`. Son propre identifiant (lire `GET /api/activities/:id`), un joueur inconnu, banni, suspendu (sanction en cours), bloqué ou dont les sorties ne sont pas visibles, une sortie inconnue ou appartenant à un autre joueur donnent tous `404` avec le même corps `{ "error": "Sortie introuvable." }`. La réponse porte `Cache-Control: no-store`.
- `GET /api/friends/leaderboard?from=&to=&metric=&sport=` (session requise, période obligatoire, sinon `400`) classe le lecteur et les joueurs qu’il suit sur `[from, to[`, avec les mêmes exclusions que le fil. `metric` choisit le critère : `distance` (par défaut), `points` (points de progression crédités par les sorties) ou `contribution` (points confirmés dans les défis collectifs, tous sports confondus). `sport` (un `activityType`, facultatif) ne compte que les sorties de ce sport, pour la distance comme pour les points ; sans lui, tous les sports s’additionnent. Un critère ou un sport inconnu donne `400`. Chaque ligne contient le joueur public, `distanceMeters`, `activityCount`, `progressPoints`, `contribution`, `rank` et `isMe`. À valeur égale du critère, le rang est partagé. Une contribution n’est datée que depuis la migration `038_contributions_datees.sql` : les plus anciennes ne comptent dans aucune période (#198).
- `GET /api/friends/suggestions` (session requise) ne propose un compte privé que s’il suit déjà le lecteur : jamais par proximité, ni par « Suivi par ».
- Un compte banni ou suspendu n’apparaît plus pour les autres joueurs : ni dans ces listes, ni dans la recherche, les abonnés, abonnements et compteurs, les notifications de suivi (celles de jeu, sans auteur, restent visibles : voir Notifications) ou la boîte de réception (`GET /api/messages/inbox`). Le filtre passe avant la limite et rien n’est supprimé : tout revient à la levée de la sanction. `GET /api/friends/:id`, le détail d’une de ses sorties (`GET /api/friends/:id/activities/:activityId`, avec son propre corps `{ "error": "Sortie introuvable." }`) et les routes de conversation (`/api/friends/:id/messages` et son `read-state`) répondent `404`, comme pour un joueur inconnu ou bloqué.
- `GET /api/friends/:id/messages?before=&limit=` (session requise, suivi réciproque) renvoie `{ messages, nextCursor }`, du plus ancien au plus récent. Les messages du lecteur portent `seen` (« Vu ») : `true` quand le destinataire les a marqués lus par `read-state`. L’heure de lecture n’est jamais renvoyée, et les messages reçus n’ont pas ce champ. Le réglage `readReceipts` (#222, `PUT /api/players/me/read-receipts`, actif par défaut, lu dans le seul profil du joueur connecté) est réciproque : si l’un des deux l’a coupé, aucun message de la conversation ne porte `seen`. `read-state` fige sur chaque message qu’il marque lu les réglages des deux joueurs (`private_messages.read_receipt`) : un message lu pendant que l’un des deux avait coupé le « Vu » garde `seen: false`, même une fois le réglage rallumé. La lecture compte toujours pour les messages non lus. Le réglage commande aussi « en train d’écrire », comme sur Instagram : le signal ne part de A vers B que si les deux ont le « Vu » actif (voir [Messagerie en temps réel](#messagerie-en-temps-réel)).
- **Réponses, modifications et suppressions** (migration `045_reponses_messages.sql`, règles dans `core/services/messageEditing.ts`). Un message 1 à 1 (`GET /api/friends/:id/messages`, `POST`, `PATCH`, et `lastMessage` de `GET /api/messages/inbox`) a la forme `{ id, senderId, text, createdAt, seen?, editedAt, deleted, replyTo }`. `editedAt` est l’heure de la dernière modification (`null` si le message n’a jamais été modifié, ou s’il est supprimé). Un message supprimé n’est plus renvoyé, comme sur Instagram : il sort de l’historique, `lastMessage` de la boîte reprend le dernier message restant et une conversation dont tout a été supprimé n’y figure plus. `before` peut désigner un message supprimé depuis le chargement de sa page. `deleted` reste dans la forme du message (`false` dans l’historique) ; `text` n’est jamais `null` : les APK installées rejettent toute la page si un `text` n’est pas une chaîne. `replyTo` vaut `null` hors réponse, ou si le message cité a disparu avec le compte de son auteur (effacement RGPD : la réponse reste, sans cible) ; sinon `{ id, senderId, text, deleted }`, où `text` garde les 160 premiers caractères (points de code) du message cité, et vaut `null` s’il est supprimé. `lastMessage.text` de la boîte garde aussi 160 caractères au plus. Un message supprimé non lu ne compte plus, ni dans `unreadCount` de `GET /api/messages/unread-count`, ni dans celui de la boîte.
  - `POST /api/friends/:id/messages` : corps `{ clientMessageId, text, replyToId? }` (strict ; `replyToId` absent ou `null` : message ordinaire). La cible doit être un message non supprimé de la même conversation, sinon `409` `{ "error": "Le message auquel tu réponds n’est plus disponible.", "code": "REPLY_UNAVAILABLE" }`. Un `replyToId` qui n’est pas un UUID donne le `400` du texte. Un réessai avec le même `clientMessageId` n’est le même message que si le texte et la cible (ou son absence) sont les mêmes, sinon `409` « Cet envoi est déjà associé à un autre message. » ; un réessai renvoie le message déjà enregistré même si sa cible a été supprimée depuis, et `409` si c’est lui qui a été modifié ou supprimé.
  - `PATCH /api/friends/:id/messages/:messageId` : corps `{ text }` (strict), mêmes règles de texte que l’envoi. `200` `{ message }`, sans `seen`. Seul l’auteur modifie son message, non supprimé, moins de 15 minutes après `createdAt` (heure du serveur). Le message garde sa place ; `editedAt` prend l’heure de la modification. Le même texte (après `trim`) renvoie `200` sans changer `editedAt`, même après le délai : un réessai réussit.
  - `DELETE /api/friends/:id/messages/:messageId` : `204` sans corps. Seul l’auteur supprime son message, sans limite de temps, pour les deux joueurs : il disparaît de leur historique. Le texte et la cible sont effacés de la base ; `edited_at` y est gardé. Idempotent : un message déjà supprimé donne aussi `204`. Envoyer la requête sans corps ni `Content-Type`.
  - Erreurs de `PATCH`, dans l’ordre : `400` « Paramètres de conversation invalides. » (`:id` ou `:messageId` qui n’est pas un UUID) ; `400` « Le message doit contenir entre 1 et 2 000 caractères. » ; `404` « Joueur introuvable. » (joueur inconnu, bloqué ou sanctionné) ; `403` « Il faut vous suivre mutuellement pour discuter. » ; `404` `{ "error": "Message introuvable.", "code": "MESSAGE_NOT_FOUND" }` (identifiant inconnu, hors de cette conversation, ou message de l’autre joueur) ; `409` `{ "error": "Ce message a été supprimé.", "code": "MESSAGE_DELETED" }` ; `409` `{ "error": "Le délai de 15 minutes pour modifier ce message est passé.", "code": "EDIT_WINDOW_CLOSED" }`. `DELETE` a les mêmes, sans le `400` du texte ni les deux `409`. Le client distingue le `404` d’un message, qui porte `code`, de celui du joueur, qui ferme la conversation.
  - Débit : 60 par minute pour chacune des deux routes, comme l’envoi. Corps : 16 Kio au plus pour `PATCH`. `Cache-Control: no-store`. Ni push ni notification : l’autre joueur voit le changement au relevé suivant de la page la plus récente.
- La boîte de réception renvoie `nextCursor` lorsqu’il reste une page. Passer ce jeton opaque dans `before` avec le même compte ; il reste valable pendant 24 h et ne dépend pas de la conversation qui terminait la page précédente. Un jeton invalide, expiré ou issu de l’ancien format UUID donne `400` : reprendre sans `before`. Les curseurs à l’intérieur d’une conversation restent des identifiants de messages.
- `GET /api/messages/unread-count` (session requise) renvoie `{ unreadCount, groupUnreadCount }`, avec `Cache-Control: no-store`. `unreadCount` ne compte toujours que les messages 1 à 1 reçus non lus : c’est le seul nombre que lisent les APK installées. `groupUnreadCount`, ajouté avec les discussions de groupe, additionne les non-lus de tous les groupes du lecteur ; l’application à jour affiche la somme des deux dans la pastille Messages. Voir « Discussions de groupe ».

# Discussions de groupe

Des amis réciproques discutent à plusieurs, sur le modèle de Strava : 25 membres au plus, créateur compris. La messagerie 1 à 1 ne change pas : ni ses routes (`/api/messages/inbox`, `/api/friends/:id/messages…`), ni ses formats, ni son curseur ; seul `GET /api/messages/unread-count` gagne `groupUnreadCount`. Règles métier : `apps/api/src/core/entities/groupChat.ts` et `core/services/groupChatRules.ts` ; service `core/services/groupChatService.ts` et routes `infrastructure/http/groupChatRoutes.ts`. Garanties de stockage (transactions, verrous, filtres par lecteur) : port `core/ports/groupChatRepository.ts`. Schéma : section qui suit `private_messages` dans `database/init.sql`, et `database/migrations/044_discussions_groupe.sql` pour une base existante ; réponses, modifications et suppressions : `045_reponses_messages.sql` et `core/services/messageEditing.ts`. Les groupes n’envoient ni push Android ni notification dans la cloche (`GET /api/notifications`) : seule la pastille Messages compte leurs non-lus.

## Règles communes

- **Session** : chaque route exige `Authorization: Bearer <jeton>`. Sans jeton valide : `401` `{ "error": "Authentification requise" }`. Compte banni ou suspendu : `403` avec le corps de la sanction, comme ailleurs (`{ "code": "ACCOUNT_BANNED", "error": "…" }` ou `{ "code": "ACCOUNT_SUSPENDED", "error": "…", "suspendedUntil": "…" }`).
- **Identité** : le joueur est toujours celui du jeton (`req.user.sub`), jamais un identifiant du corps, de l’URL ou d’un en-tête ; `members/me` désigne le joueur du jeton.
- **Accès** : seul un membre actuel lit un groupe, y écrit, le renomme, y ajoute des amis ou le quitte, ce que la base vérifie à chaque requête. Un groupe inconnu et un groupe dont le joueur n’est pas, ou plus, membre donnent le même `404` `{ "error": "Discussion introuvable." }`, sur toutes les routes qui portent `:groupId`. Pas de rôle en V1 : tous les membres ont les mêmes droits, et personne ne retire un autre membre.
- **Cache** : toutes les réponses des routes `/api/group-chats…` et `/api/friends/mutual`, erreurs comprises (`400`, `401`, `403`, `404`, `409`, `413`, `429`), portent `Cache-Control: no-store`, posé par un crochet `onRequest` (`noStore` de `teamRoutes.ts`) qui précède la lecture du corps, `authenticate` et le limiteur.
- **Validation** (schémas en fin de section) : corps et requête en `z.strictObject` (un champ ou un paramètre inconnu donne `400`), paramètres d’URL en `z.object`. Les identifiants sont des UUID, convertis en minuscules ; les identifiants renvoyés sont en minuscules. Le `400` d’un `:groupId` invalide, « Identifiant de discussion invalide. », l’emporte sur celui du corps ou de la requête ; chaque route a ensuite son propre message `400`, donné avec elle.
- **Textes** : l’API retire les espaces et sauts de ligne de début et de fin (`trim()`), puis compte les caractères en points de code, comme `char_length` de PostgreSQL : une émoticône compte pour un. Nom du groupe : 1 à 60 caractères, sans caractère de contrôle, saut de ligne compris. Message : 1 à 2 000 caractères ; le saut de ligne (`\n`) est le seul caractère de contrôle permis (ni tabulation, ni retour chariot, ni caractère nul). Une demi-paire de substitution isolée est refusée. Le texte enregistré et renvoyé est le texte débarrassé de ses blancs de bord.
- **Routes sans corps** (`DELETE /api/group-chats/:groupId/members/me` et `DELETE …/messages/:messageId`) : envoyer la requête sans corps ni en-tête `Content-Type`. Fastify refuse en `400` un corps vide annoncé comme JSON ; un corps envoyé quand même est ignoré.
- **Erreurs** : `{ "error": "<message>" }`, sans `code`, sauf les refus propres à un message (modification, suppression, réponse), qui ajoutent `code` (`{ "error": "Message introuvable.", "code": "MESSAGE_NOT_FOUND" }`) pour que le client ne les confonde pas avec la disparition de la discussion. Les messages sont en français, au tutoiement, avec l’apostrophe typographique (’). Chaque route liste ses erreurs dans l’ordre de ses contrôles : seule la première rencontrée est renvoyée.
- **Ordre général** : un corps trop grand (`413`) ou un JSON mal formé (`400` de Fastify, `FST_ERR_CTP_INVALID_JSON_BODY`) est refusé avant l’authentification ; viennent ensuite le `401` ou le `403` d’`authenticate`, puis le `429` du limiteur, puis les contrôles de la route.
- **Débit** : limites par joueur (`perPlayerLimit` de `teamRoutes.ts` : `keyGenerator: (req) => req.user.sub`, `hook: 'preHandler'`, donc après `authenticate`), avec un compteur par route : `POST /api/group-chats` 10 par heure, `PUT …/name` 20 par heure, `POST …/members` 30 par heure, `POST …/messages`, `PATCH …/messages/:messageId` et `DELETE …/messages/:messageId` 60 par minute chacune, `POST …/typing` 20 par minute. Les lectures, le départ et le repère de lecture ne sont pas limités. Le compteur passe avant la validation : une requête authentifiée compte même si la route la refuse ensuite, et un réessai compte comme une requête. Au-delà : `429` avec le corps du limiteur, en anglais (`{ "statusCode": 429, "error": "Too Many Requests", "message": "Rate limit exceeded, retry in 1 minute" }`, durée variable) et l’en-tête `retry-after` en secondes.
- **Taille des corps** (`bodyLimit`) : 16 Kio pour l’envoi et la modification d’un message (2 000 caractères de 4 octets tiennent en 8 000 octets), 8 Kio pour les autres corps. Au-delà : `413` avec le corps d’erreur de Fastify, en anglais (`{ "statusCode": 413, "code": "FST_ERR_CTP_BODY_TOO_LARGE", "error": "Payload Too Large", "message": "Request body is too large" }`).
- **Dates** : ISO 8601 en UTC, avec millisecondes (`2026-12-06T08:12:31.402Z`).
- **Ordre des messages** : à l’enregistrement, chaque message ou événement reçoit une position interne, jamais renvoyée, qui fixe l’ordre de l’historique, des pages et des non-lus. `createdAt` peut ne pas croître d’un message au suivant (deux envois simultanés) : l’application garde l’ordre de l’API et ne trie jamais par date. Un message ne devient visible qu’après tous ceux qui le précèdent dans le groupe : un relevé ne saute jamais un message enregistré plus tard.
- **Historique** : un membre lit à partir de son arrivée, l’événement d’arrivée compris : `created` pour les membres de la création, son propre `member_added` pour un joueur ajouté. Ce qui précède lui reste invisible, aperçu de la liste compris. Réajouté après un départ, il repart de son nouvel ajout. Les messages et événements d’un membre parti restent dans l’historique des autres.
- **Non-lus** : messages `text` non supprimés d’un autre membre, visibles du lecteur, postérieurs à son arrivée et à son repère de lecture. Les événements ne comptent jamais, et un nouveau membre arrive sans non-lu. Le repère de lecture ne fait qu’avancer (`PUT …/read-state`) ; l’envoi d’un message ne le déplace pas.
- **Joueurs masqués** : un membre bloqué par le lecteur ou qui l’a bloqué, ou dont le compte est banni ou suspendu (sanction en cours), disparaît pour lui : ses messages, les événements dont il est l’auteur ou la cible, sa place dans `members` et dans `memberCount`. Ces filtres passent avant toute limite. Rien n’est supprimé : tout revient, à sa place dans l’historique, à la levée du blocage ou de la sanction. Un blocage ne change pas l’appartenance : les deux joueurs restent membres, et ce que le lecteur a écrit lui reste visible.
- **Capacité et plafond** : 25 membres au plus par groupe, 100 groupes au plus par joueur. Les deux comptent tout le monde, joueurs masqués et comptes sanctionnés compris : un groupe peut être complet avec moins de 25 membres visibles.
- **Amitié** : l’amitié réciproque (chacun suit l’autre) n’est exigée qu’à la création et à l’ajout, entre leur auteur et chaque joueur ajouté, jamais entre les autres membres. Un suivi retiré ensuite ne change ni l’appartenance ni l’historique. Un blocage entre le joueur ajouté et un autre membre n’empêche pas l’ajout : le refuser révélerait ce blocage.
- **Concurrence** : deux créations identiques simultanées donnent un seul groupe, renvoyé aux deux ; deux envois identiques simultanés, un seul message, renvoyé aux deux. Des ajouts simultanés ne dépassent jamais 25 membres, ni des créations ou des ajouts simultanés 100 groupes pour un joueur : la requête de trop reçoit `409`. Quand les deux derniers membres partent en même temps, les deux reçoivent `204` et le groupe est supprimé.
- **Compte supprimé** (hors API) : ses appartenances, ses messages et les événements qui le nomment disparaissent avec lui ; un groupe resté sans membre n’est plus lu par personne.

## Messages d’erreur

| Statut | Message (`error`) | Routes et cas |
| --- | --- | --- |
| 400 | Identifiant de discussion invalide. | toute route avec `:groupId`, contrôlé en premier |
| 400 | Choisis un nom de 1 à 60 caractères et de 2 à 24 amis. | création |
| 400 | Le nom du groupe doit contenir de 1 à 60 caractères. | renommage |
| 400 | Choisis de 1 à 24 amis à ajouter. | ajout |
| 400 | Paramètres de discussion invalides. | page de messages |
| 400 | Le message doit contenir entre 1 et 2 000 caractères. | envoi |
| 400 | Repère de lecture invalide. | repère de lecture |
| 400 | Identifiant de message invalide. | modification, suppression : `:messageId` qui n’est pas un UUID, contrôlé après `:groupId` |
| 403 | Il faut vous suivre mutuellement pour ajouter ce joueur. | création, ajout |
| 404 | Discussion introuvable. | toute route avec `:groupId` : groupe inconnu, ou joueur qui n’en est pas (ou plus) membre |
| 404 | Joueur introuvable. | création, ajout |
| 404 | Message introuvable dans la discussion. | repère de lecture |
| 404 | Message introuvable. | modification, suppression (`code` `MESSAGE_NOT_FOUND`) : identifiant inconnu, d’un autre groupe, antérieur à l’arrivée du lecteur, message d’un autre membre ou événement |
| 409 | Cette création est déjà associée à un autre groupe. | création |
| 409 | Tu fais déjà partie de 100 groupes. | création |
| 409 | Un des joueurs choisis fait déjà partie de 100 groupes. | création, ajout |
| 409 | Ce groupe est complet. | ajout |
| 409 | Cet envoi est déjà associé à un autre message. | envoi |
| 409 | Le message auquel tu réponds n’est plus disponible. | envoi avec `replyToId` (`code` `REPLY_UNAVAILABLE`) |
| 409 | Ce message a été supprimé. | modification (`code` `MESSAGE_DELETED`) |
| 409 | Le délai de 15 minutes pour modifier ce message est passé. | modification (`code` `EDIT_WINDOW_CLOSED`) |

S’y ajoutent les réponses communes : `401` et `403` d’`authenticate`, `413` et `400` de Fastify, `429` du limiteur. Quand un même statut a plusieurs causes sur une route (les deux `404` de l’ajout et du repère de lecture, les `409` de la création et de l’ajout), le message exact les distingue.

## Objets renvoyés

```ts
/** Joueur complet : les champs des autres listes de joueurs, recopiés un par un (comme les équipes). */
interface Player {
  id: string;
  username: string;
  level: number;
  experience: number; // points de progression
  createdAt: string;
  avatarUrl: string | null; // « /api/players/:id/avatar?v=… », null sans photo
  practicedSport: string | null; // sport du profil (PRACTICED_SPORTS), null s’il n’est pas renseigné
  accountVisibility: 'public' | 'private';
  equippedFrame: string | null; // cadre d’avatar équipé (Récompenses), null sans cadre
}

/** Joueur réduit : auteur ou cible d’un message, aperçu des membres dans la liste des groupes. */
interface GroupChatPlayer {
  id: string;
  username: string;
  avatarUrl: string | null;
  equippedFrame: string | null; // cadre d’avatar équipé, null sans cadre ; une APK antérieure l’ignore
}

type GroupChatMessageType = 'text' | 'created' | 'member_added' | 'member_left' | 'renamed';

/** Message ou événement : même forme pour tous les types. */
interface GroupChatMessage {
  id: string;
  type: GroupChatMessageType;
  sender: GroupChatPlayer; // auteur du message ou de l’action
  target: GroupChatPlayer | null; // joueur ajouté (member_added), sinon null
  text: string | null; // message (text), nom initial (created, null pour un groupe créé sans nom) ou nouveau nom (renamed), sinon null
  createdAt: string;
  editedAt: string | null; // dernière modification d’un message text ; null s’il n’a jamais été modifié, s’il est supprimé, et pour un événement
  deleted: boolean; // message text supprimé pour tout le monde ; false pour un événement
  replyTo: GroupChatReply | null; // message cité par une réponse ; null hors réponse, pour un message supprimé, pour un événement, ou si le message cité a disparu avec le compte de son auteur
}

/** Message cité, tel que le lecteur le voit. */
interface GroupChatReply {
  id: string;
  sender: GroupChatPlayer | null; // null si unavailable
  text: string | null; // 160 premiers caractères (points de code) ; null si deleted ou unavailable
  state: 'visible' | 'deleted' | 'unavailable';
}

/** Groupe dans la liste (GET /api/group-chats) : tout dépend du lecteur, sauf id et name. */
interface GroupChatSummary {
  id: string;
  name: string | null; // null pour un groupe sans nom : le client compose le titre avec members et memberCount
  memberCount: number; // membres visibles du lecteur, lui compris : 1 au moins
  members: GroupChatPlayer[]; // trois autres membres visibles au plus, par pseudo (casse ignorée), puis identifiant
  lastMessage: GroupChatMessage | null; // dernier message visible de son historique, événements compris
  unreadCount: number; // ses non-lus dans ce groupe
}

/** Détail d’un groupe (GET /api/group-chats/:groupId, création). */
interface GroupChatDetails {
  id: string;
  name: string | null; // nom actuel ; null pour un groupe sans nom : le client compose le titre avec les autres membres
  createdAt: string;
  members: { player: Player; joinedAt: string; isMe: boolean }[];
}
```

| `type` | `sender` | `target` | `text` |
| --- | --- | --- | --- |
| `text` | auteur du message | `null` | message, 1 à 2 000 caractères |
| `created` | créateur | `null` | nom du groupe à sa création, `null` pour un groupe créé sans nom |
| `member_added` | membre qui ajoute | joueur ajouté | `null` |
| `member_left` | membre parti | `null` | `null` |
| `renamed` | membre qui renomme | `null` | nouveau nom |

- `replyTo.state` dépend du lecteur : `visible` (auteur et extrait) ; `deleted` (message cité supprimé : son auteur, sans texte) ; `unavailable` quand le message cité existe mais que le lecteur ne le voit pas, parce qu’il précède son arrivée ou que son auteur lui est masqué (blocage dans un sens ou dans l’autre, sanction en cours) : ni auteur ni texte. Un message cité supprimé et invisible du lecteur reste `unavailable`. La réponse elle-même suit les règles de visibilité de son propre auteur.
- Un message supprimé n’est plus renvoyé, comme sur Instagram : il sort de l’historique, et `lastMessage` de la liste reprend le dernier message ou événement restant. `before` peut désigner un message supprimé depuis le chargement de sa page. Le texte d’origine est effacé de la base. `deleted` reste dans la forme du message (`false` dans l’historique).
- `members` n’a pas la même forme dans la liste (joueurs réduits, sans le lecteur) et dans le détail (`{ player, joinedAt, isMe }`, lecteur compris).
- `lastMessage.text` ne garde que les 160 premiers caractères (points de code), sans espace ni saut de ligne final et sans signe de troncature ; le texte complet se lit dans la discussion. `lastMessage` vaut `null` quand aucun message de l’historique du lecteur ne lui est visible, par exemple si l’auteur de son arrivée lui est masqué.
- Un message `text` est une bulle, avec son auteur sur les bulles reçues ; un événement est une ligne centrée, sans bulle, par exemple *Lea a créé le groupe « Sortie du dimanche »*, *Lea a ajouté Max*, *Sam a quitté le groupe* ou *Zoe a renommé le groupe « Sortie du dimanche matin »* (*Tu as ajouté Max* quand le lecteur en est l’auteur).

Les exemples suivent un même groupe. Lea le crée avec Hugo, Zoe et Sam, puis Sam le quitte. Le lendemain, Lea ajoute Max et Zoe renomme le groupe. Le surlendemain, Lea et Max écrivent. Hugo n’a rien lu depuis la création.

| Message | `id` | `createdAt` |
| --- | --- | --- |
| `created` par Lea, « Sortie du dimanche » | `2a4c6e8f-0b2d-4f6a-8b0c-2d4e6f8a0b3c` | `2026-12-04T18:02:11.204Z` |
| `member_left` de Sam | `6c8e0a2b-4d6f-4b8a-9c1e-3f5a7c9e1b4d` | `2026-12-04T19:30:00.517Z` |
| `member_added` de Max par Lea | `4b6d8f0a-2c4e-4a6b-8d0f-1a3c5e7a9b2d` | `2026-12-05T07:45:12.880Z` |
| `renamed` par Zoe, « Sortie du dimanche matin » | `7d9f1b3c-5e7a-4c9b-a1d3-5f7b9d1f3a5e` | `2026-12-05T20:01:44.093Z` |
| `text` de Lea, « Rendez-vous devant la mairie. » | `8e2f4a6c-1b3d-4f5e-a7c9-0d2b4f6a8c1e` | `2026-12-06T08:12:31.402Z` |
| `text` de Max, « Je serai là. » | `9a1c3e5f-7b9d-4f1a-8c3e-5a7c9e1f3b5d` | `2026-12-06T08:14:02.716Z` |

Groupe : `3f6d2a1b-8c4e-4b7a-9d2f-6e1c0b5a4d39`, créé avec `clientGroupId` `c2a7e9f1-4b3d-4e8a-b6c5-1d0f9e8a7b65`. Les joueurs sont ceux des exemples d’équipes.

## Amis réciproques

### `GET /api/friends/mutual`

- Tout joueur. `200` `{ "friends": Player[] }` : les joueurs qu’il suit et qui le suivent, sans les comptes bannis ou suspendus ni les joueurs bloqués dans un sens ou dans l’autre, par pseudo (casse ignorée) puis identifiant, sans limite, comme `GET /api/friends`. L’application y choisit les joueurs d’une création ou d’un ajout ; un compte privé y figure, puisque l’amitié est réciproque.
- Pas de débit.
- Exemple, vu par Lea :

  ```json
  {
    "friends": [
      { "id": "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d", "username": "Hugo", "level": 5, "experience": 4120, "createdAt": "2026-10-02T17:40:00.000Z", "avatarUrl": null, "practicedSport": null, "accountVisibility": "public", "equippedFrame": null },
      { "id": "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d", "username": "Max", "level": 2, "experience": 1500, "createdAt": "2026-11-20T12:00:00.000Z", "avatarUrl": null, "practicedSport": null, "accountVisibility": "public", "equippedFrame": null },
      { "id": "e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8", "username": "Sam", "level": 9, "experience": 8300, "createdAt": "2026-08-30T19:21:07.000Z", "avatarUrl": null, "practicedSport": "bike", "accountVisibility": "public", "equippedFrame": null },
      { "id": "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a", "username": "Zoe", "level": 6, "experience": 5600, "createdAt": "2026-10-20T06:55:13.000Z", "avatarUrl": null, "practicedSport": "trail", "accountVisibility": "private", "equippedFrame": null }
    ]
  }
  ```

## Groupes

### `GET /api/group-chats`

- Tout joueur. `200` `{ "groups": GroupChatSummary[] }` : tous ses groupes, sans pagination (100 au plus, par le plafond), du plus récemment actif au plus ancien. L’activité d’un groupe est son dernier message visible de l’historique du lecteur, événements compris, sinon l’arrivée du lecteur ; deux groupes ne sont jamais à égalité. Un message masqué ne fait pas remonter un groupe. Sans groupe : `{ "groups": [] }`.
- Pas de débit.
- Exemple, vu par Hugo :

  ```json
  {
    "groups": [
      {
        "id": "3f6d2a1b-8c4e-4b7a-9d2f-6e1c0b5a4d39",
        "name": "Sortie du dimanche matin",
        "memberCount": 4,
        "members": [
          { "id": "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71", "username": "Lea", "avatarUrl": "/api/players/1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71/avatar?v=1764320400000", "equippedFrame": null },
          { "id": "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d", "username": "Max", "avatarUrl": null, "equippedFrame": null },
          { "id": "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a", "username": "Zoe", "avatarUrl": null, "equippedFrame": null }
        ],
        "lastMessage": {
          "id": "9a1c3e5f-7b9d-4f1a-8c3e-5a7c9e1f3b5d",
          "type": "text",
          "sender": { "id": "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d", "username": "Max", "avatarUrl": null, "equippedFrame": null },
          "target": null,
          "text": "Je serai là.",
          "createdAt": "2026-12-06T08:14:02.716Z",
          "editedAt": null,
          "deleted": false,
          "replyTo": null
        },
        "unreadCount": 2
      }
    ]
  }
  ```

### `POST /api/group-chats`

- Tout joueur : crée un groupe dont il devient membre, avec des amis réciproques. Corps :

  ```json
  {
    "clientGroupId": "c2a7e9f1-4b3d-4e8a-b6c5-1d0f9e8a7b65",
    "name": "Sortie du dimanche",
    "memberIds": ["5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d", "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a", "e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8"]
  }
  ```

- `clientGroupId` : UUID tiré par l’application pour cette création et gardé à chaque réessai. `name` : facultatif, voir « Textes » ; deux groupes peuvent porter le même nom. Absent ou `null`, le groupe est créé sans nom : `name` vaut `null` dans les réponses et l’événement `created` n’a pas de texte. Aucun pseudo n’est alors stocké : l’application compose le titre de chaque lecteur avec les autres membres qu’il voit (« Hugo et Lea », « Ana, Ben, Cleo et 2 autres »), et un membre bloqué ou sanctionné en disparaît. Un renommage exige un nom ; on ne revient pas à un groupe sans nom. `memberIds` : 2 à 24 identifiants distincts (casse ignorée), sans le sien ; avec le créateur, le groupe compte de 3 à 25 membres.
- `201` `{ "group": GroupChatDetails }`, vu par le créateur : dans l’exemple, Lea en tête, puis Hugo, Sam et Zoe. Le groupe commence par l’événement `created` (auteur : le créateur, `text` : le nom), qui est l’arrivée de tous les membres, créateur compris : leur historique commence là, sans non-lu. La création n’ajoute aucun `member_added`.
- **Réessai** : s’il existe déjà un groupe de ce créateur avec ce `clientGroupId`, l’API le compare au corps, sans autre contrôle. Même nom (après `trim`, à la lettre près, ou nom absent des deux côtés) que l’événement `created`, et même ensemble de membres que ceux arrivés par cet événement et encore membres, créateur compris (ordre et casse ignorés) : `201` avec le détail actuel du groupe (nom et membres d’aujourd’hui), sans aucune écriture. Sinon : `409` « Cette création est déjà associée à un autre groupe. », y compris quand un membre de la création, ou le créateur, a quitté le groupe depuis. Un groupe supprimé n’est plus retrouvé : le même `clientGroupId` crée alors un nouveau groupe.
- Erreurs, dans l’ordre : `400` « Choisis un nom de 1 à 60 caractères et de 2 à 24 amis. » (corps invalide, y compris son propre identifiant ou un doublon) ; `409` « Cette création est déjà associée à un autre groupe. » ; `404` « Joueur introuvable. » (identifiant inconnu, compte banni ou suspendu, ou blocage dans un sens ou dans l’autre avec le créateur) ; `403` « Il faut vous suivre mutuellement pour ajouter ce joueur. » (un joueur qui ne suit pas le créateur, ou que le créateur ne suit pas) ; `409` « Tu fais déjà partie de 100 groupes. » ; `409` « Un des joueurs choisis fait déjà partie de 100 groupes. ». Chaque contrôle porte sur toute la liste avant le suivant : un joueur introuvable l’emporte sur un joueur non ami, où qu’il soit dans la liste.
- Débit : 10 par heure. Corps : 8 Kio au plus.

### `GET /api/group-chats/:groupId`

- Membre. `200` `{ "group": GroupChatDetails }`.
- `members` : le lecteur en tête (`isMe: true`), puis les membres qu’il peut voir, par pseudo (casse ignorée), puis identifiant. `joinedAt` : heure de la dernière arrivée de chacun.
- Erreurs : `400` « Identifiant de discussion invalide. » ; `404` « Discussion introuvable. ».
- Pas de débit.
- Exemple, vu par Hugo :

  ```json
  {
    "group": {
      "id": "3f6d2a1b-8c4e-4b7a-9d2f-6e1c0b5a4d39",
      "name": "Sortie du dimanche matin",
      "createdAt": "2026-12-04T18:02:11.204Z",
      "members": [
        {
          "player": { "id": "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d", "username": "Hugo", "level": 5, "experience": 4120, "createdAt": "2026-10-02T17:40:00.000Z", "avatarUrl": null, "practicedSport": null, "accountVisibility": "public", "equippedFrame": null },
          "joinedAt": "2026-12-04T18:02:11.204Z",
          "isMe": true
        },
        {
          "player": { "id": "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71", "username": "Lea", "level": 8, "experience": 7250, "createdAt": "2026-09-14T08:12:45.000Z", "avatarUrl": "/api/players/1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71/avatar?v=1764320400000", "practicedSport": "run", "accountVisibility": "public", "equippedFrame": null },
          "joinedAt": "2026-12-04T18:02:11.204Z",
          "isMe": false
        },
        {
          "player": { "id": "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d", "username": "Max", "level": 2, "experience": 1500, "createdAt": "2026-11-20T12:00:00.000Z", "avatarUrl": null, "practicedSport": null, "accountVisibility": "public", "equippedFrame": null },
          "joinedAt": "2026-12-05T07:45:12.880Z",
          "isMe": false
        },
        {
          "player": { "id": "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a", "username": "Zoe", "level": 6, "experience": 5600, "createdAt": "2026-10-20T06:55:13.000Z", "avatarUrl": null, "practicedSport": "trail", "accountVisibility": "private", "equippedFrame": null },
          "joinedAt": "2026-12-04T18:02:11.204Z",
          "isMe": false
        }
      ]
    }
  }
  ```

### `PUT /api/group-chats/:groupId/name`

- Membre : renomme le groupe. Corps : `{ "name": "Sortie du dimanche matin" }`. `204` sans corps.
- Un nom différent du nom actuel (après `trim`, à la lettre près) le remplace et ajoute l’événement `renamed` (auteur : le membre, `text` : le nouveau nom). Le nom actuel ne change rien et n’ajoute aucun événement.
- Erreurs : `400` « Identifiant de discussion invalide. » ; `400` « Le nom du groupe doit contenir de 1 à 60 caractères. » ; `404` « Discussion introuvable. ».
- Débit : 20 par heure. Corps : 8 Kio au plus.

### `POST /api/group-chats/:groupId/members`

- Membre : ajoute de ses amis réciproques. Corps : `{ "playerIds": ["0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d"] }`, 1 à 24 identifiants distincts (casse ignorée), sans le sien. `204` sans corps.
- Chaque nouveau membre reçoit un événement `member_added` (auteur : le membre qui ajoute, `target` : le joueur ajouté), dans l’ordre de `playerIds` ; son historique commence à cet événement, sans non-lu. Les joueurs déjà membres sont ignorés, sans erreur : s’ils le sont tous, `204` sans aucune écriture. Tout ou rien : un refus n’ajoute personne.
- Erreurs, dans l’ordre : `400` « Identifiant de discussion invalide. » ; `400` « Choisis de 1 à 24 amis à ajouter. » (y compris son propre identifiant ou un doublon) ; `404` « Discussion introuvable. » ; `404` « Joueur introuvable. » (identifiant inconnu, compte banni ou suspendu, ou blocage dans un sens ou dans l’autre avec le membre qui ajoute, même pour un joueur déjà membre) ; `403` « Il faut vous suivre mutuellement pour ajouter ce joueur. » (pas ami réciproque du membre qui ajoute, même s’il est déjà membre) ; `409` « Ce groupe est complet. » (membres actuels, masqués et sanctionnés compris, plus les nouveaux : plus de 25) ; `409` « Un des joueurs choisis fait déjà partie de 100 groupes. » (nouveaux membres seulement). Chaque contrôle porte sur toute la liste avant le suivant.
- Débit : 30 par heure. Corps : 8 Kio au plus.

### `DELETE /api/group-chats/:groupId/members/me`

- Membre : quitte le groupe. Sans corps. `204` sans corps.
- Son appartenance est supprimée et l’événement `member_left` (auteur : lui) s’ajoute pour les autres. Il perd l’accès à tout l’historique ; réajouté plus tard, il repart de son nouvel ajout.
- Départ du dernier membre, en comptant les membres masqués et les comptes sanctionnés : le groupe est supprimé avec ses messages, sans événement, et la réponse reste `204`.
- Erreurs : `400` « Identifiant de discussion invalide. » ; `404` « Discussion introuvable. », y compris pour un départ répété, que l’application traite comme un départ réussi.
- Pas de débit.

## Messages

### `GET /api/group-chats/:groupId/messages?before=…&limit=…`

- Membre. `200` `{ "messages": GroupChatMessage[], "nextCursor": string | null }`.
- `messages` : messages et événements visibles de son historique, du plus ancien au plus récent, `limit` au plus (1 à 50, 30 par défaut). Sans `before` : les plus récents ; avec `before` : ceux qui précèdent ce message.
- `before` : identifiant d’un message du groupe, en pratique le `nextCursor` de la page précédente. Il est cherché dans le groupe sans filtre de visibilité : un message masqué depuis reste un repère valable. Un repère inconnu, d’un autre groupe ou antérieur à l’arrivée du lecteur donne `{ "messages": [], "nextCursor": null }`.
- `nextCursor` : identifiant du plus ancien message de la page quand des messages visibles plus anciens restent dans son historique, sinon `null`.
- Erreurs : `400` « Identifiant de discussion invalide. » ; `400` « Paramètres de discussion invalides. » (`before` qui n’est pas un UUID, `limit` hors de 1 à 50 ou non entier, paramètre inconnu) ; `404` « Discussion introuvable. ».
- Pas de débit : la discussion ouverte relit la page la plus récente toutes les 5 s.
- Exemple, vu par Hugo, `?limit=4` :

  ```json
  {
    "messages": [
      {
        "id": "4b6d8f0a-2c4e-4a6b-8d0f-1a3c5e7a9b2d",
        "type": "member_added",
        "sender": { "id": "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71", "username": "Lea", "avatarUrl": "/api/players/1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71/avatar?v=1764320400000", "equippedFrame": null },
        "target": { "id": "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d", "username": "Max", "avatarUrl": null, "equippedFrame": null },
        "text": null,
        "createdAt": "2026-12-05T07:45:12.880Z",
        "editedAt": null,
        "deleted": false,
        "replyTo": null
      },
      {
        "id": "7d9f1b3c-5e7a-4c9b-a1d3-5f7b9d1f3a5e",
        "type": "renamed",
        "sender": { "id": "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a", "username": "Zoe", "avatarUrl": null, "equippedFrame": null },
        "target": null,
        "text": "Sortie du dimanche matin",
        "createdAt": "2026-12-05T20:01:44.093Z",
        "editedAt": null,
        "deleted": false,
        "replyTo": null
      },
      {
        "id": "8e2f4a6c-1b3d-4f5e-a7c9-0d2b4f6a8c1e",
        "type": "text",
        "sender": { "id": "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71", "username": "Lea", "avatarUrl": "/api/players/1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71/avatar?v=1764320400000", "equippedFrame": null },
        "target": null,
        "text": "Rendez-vous devant la mairie.",
        "createdAt": "2026-12-06T08:12:31.402Z",
        "editedAt": null,
        "deleted": false,
        "replyTo": null
      },
      {
        "id": "9a1c3e5f-7b9d-4f1a-8c3e-5a7c9e1f3b5d",
        "type": "text",
        "sender": { "id": "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d", "username": "Max", "avatarUrl": null, "equippedFrame": null },
        "target": null,
        "text": "Je serai là.",
        "createdAt": "2026-12-06T08:14:02.716Z",
        "editedAt": null,
        "deleted": false,
        "replyTo": null
      }
    ],
    "nextCursor": "4b6d8f0a-2c4e-4a6b-8d0f-1a3c5e7a9b2d"
  }
  ```

- Page suivante, `?before=4b6d8f0a-2c4e-4a6b-8d0f-1a3c5e7a9b2d&limit=4` :

  ```json
  {
    "messages": [
      {
        "id": "2a4c6e8f-0b2d-4f6a-8b0c-2d4e6f8a0b3c",
        "type": "created",
        "sender": { "id": "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71", "username": "Lea", "avatarUrl": "/api/players/1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71/avatar?v=1764320400000", "equippedFrame": null },
        "target": null,
        "text": "Sortie du dimanche",
        "createdAt": "2026-12-04T18:02:11.204Z",
        "editedAt": null,
        "deleted": false,
        "replyTo": null
      },
      {
        "id": "6c8e0a2b-4d6f-4b8a-9c1e-3f5a7c9e1b4d",
        "type": "member_left",
        "sender": { "id": "e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8", "username": "Sam", "avatarUrl": null, "equippedFrame": null },
        "target": null,
        "text": null,
        "createdAt": "2026-12-04T19:30:00.517Z",
        "editedAt": null,
        "deleted": false,
        "replyTo": null
      }
    ],
    "nextCursor": null
  }
  ```

- Vu par Max, `?limit=4` renvoie les quatre messages de la première page avec `"nextCursor": null` : son historique commence à son arrivée.

### `POST /api/group-chats/:groupId/messages`

- Membre. Corps : `{ "clientMessageId": "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b", "text": "J’arrive avec Zoe." }`. `clientMessageId` : UUID tiré par l’application pour ce message et gardé avec son texte à chaque réessai.
- Réponse : ajouter `"replyToId": "<identifiant du message cité>"` (absent ou `null` : message ordinaire). La cible doit être un message `text` non supprimé du même groupe, que l’auteur de la réponse voit : postérieur à son arrivée, d’un auteur qui ne lui est pas masqué. Sinon `409` `REPLY_UNAVAILABLE`, sans rien enregistrer. Le message renvoyé porte `replyTo` avec `state: "visible"`.
- `201` `{ "message": GroupChatMessage }`, de type `text`. Exemple, envoyé par Hugo :

  ```json
  {
    "message": {
      "id": "0b2d4f6a-8c0e-4a2c-9e4a-6c8e0a2c4e6a",
      "type": "text",
      "sender": { "id": "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d", "username": "Hugo", "avatarUrl": null, "equippedFrame": null },
      "target": null,
      "text": "J’arrive avec Zoe.",
      "createdAt": "2026-12-06T08:20:45.118Z",
      "editedAt": null,
      "deleted": false,
      "replyTo": null
    }
  }
  ```

- **Réessai** : le même `clientMessageId` avec le même groupe, le même texte (après `trim`) et la même cible de réponse (ou aucune) renvoie `201` et le même message (même `id`, même `createdAt`), y compris pour deux envois simultanés, et même si le message cité a été supprimé depuis. Le même `clientMessageId` avec un autre groupe, un autre texte ou une autre cible donne `409`, comme le réessai d’un message modifié ou supprimé depuis. Les identifiants d’envoi de la messagerie 1 à 1 sont indépendants : en réutiliser un ici n’est pas un conflit.
- Erreurs, dans l’ordre : `400` « Identifiant de discussion invalide. » ; `400` « Le message doit contenir entre 1 et 2 000 caractères. » (`replyToId` qui n’est pas un UUID compris) ; `404` « Discussion introuvable. » (réessai après un départ compris) ; `409` « Cet envoi est déjà associé à un autre message. » ; `409` `{ "error": "Le message auquel tu réponds n’est plus disponible.", "code": "REPLY_UNAVAILABLE" }`.
- Débit : 60 par minute. Corps : 16 Kio au plus. Ni push ni notification : les autres membres voient le message au relevé suivant, et dans leurs non-lus.

### `PATCH /api/group-chats/:groupId/messages/:messageId`

- Membre, auteur du message. Corps : `{ "text": "J’arrive avec Zoe et Max." }`, mêmes règles de texte que l’envoi. `200` `{ "message": GroupChatMessage }`, avec le nouveau texte et `editedAt` à l’heure de la modification ; le message garde sa place dans l’historique.
- Seul un message `text` du lecteur, postérieur à sa dernière arrivée, non supprimé, et créé il y a moins de 15 minutes (heure du serveur) se modifie. Le même texte (après `trim`) renvoie `200` et le message inchangé, sans toucher `editedAt`, même après le délai : un réessai réussit. Pas d’historique des modifications.
- Erreurs, dans l’ordre : `400` « Identifiant de discussion invalide. » ; `400` « Identifiant de message invalide. » ; `400` « Le message doit contenir entre 1 et 2 000 caractères. » ; `404` « Discussion introuvable. » ; `404` `{ "error": "Message introuvable.", "code": "MESSAGE_NOT_FOUND" }` (identifiant inconnu, d’un autre groupe, antérieur à l’arrivée du lecteur, message d’un autre membre ou événement) ; `409` `{ "error": "Ce message a été supprimé.", "code": "MESSAGE_DELETED" }` ; `409` `{ "error": "Le délai de 15 minutes pour modifier ce message est passé.", "code": "EDIT_WINDOW_CLOSED" }`.
- Débit : 60 par minute. Corps : 16 Kio au plus. Les autres membres voient le nouveau texte au relevé suivant de la page la plus récente.

### `DELETE /api/group-chats/:groupId/messages/:messageId`

- Membre, auteur du message. `204` sans corps. Supprime le message pour tout le monde, sans limite de temps : il disparaît de l’historique de chaque membre, et son texte et sa cible sont effacés de la base. Idempotent : un message déjà supprimé donne aussi `204`. S’il n’était pas lu, il sort des non-lus des autres membres.
- Mêmes conditions que la modification, sans le délai. Erreurs, dans l’ordre : `400` « Identifiant de discussion invalide. » ; `400` « Identifiant de message invalide. » ; `404` « Discussion introuvable. » ; `404` `MESSAGE_NOT_FOUND`.
- Débit : 60 par minute. Envoyer la requête sans corps ni `Content-Type`.

### `PUT /api/group-chats/:groupId/read-state`

- Membre. Corps : `{ "through": "9a1c3e5f-7b9d-4f1a-8c3e-5a7c9e1f3b5d" }`, identifiant du message le plus récent affiché, événement compris. `204` sans corps.
- Le repère de lecture du lecteur passe au plus haut entre l’actuel et ce message : tout message jusqu’à lui compris est lu. Idempotent ; un repère plus ancien ne fait rien reculer. Dans l’exemple, l’`unreadCount` du groupe et le `groupUnreadCount` de Hugo passent de 2 à 0.
- `through` doit appartenir au groupe et à l’historique du lecteur, à partir de son arrivée. Il est cherché sans filtre de visibilité : un message dont l’auteur est masqué depuis reste valable.
- Erreurs, dans l’ordre : `400` « Identifiant de discussion invalide. » ; `400` « Repère de lecture invalide. » ; `404` « Discussion introuvable. » ; `404` « Message introuvable dans la discussion. » (identifiant inconnu, d’un autre groupe ou antérieur à l’arrivée).
- Pas de débit. Corps : 8 Kio au plus.

### `GET /api/messages/unread-count`

- Route existante de la messagerie 1 à 1, qui gagne un champ. `200` `{ "unreadCount": 1, "groupUnreadCount": 2 }`.
- `unreadCount` ne change pas : messages 1 à 1 reçus non lus, seul nombre que lisent les APK installées. `groupUnreadCount` : somme des non-lus du lecteur dans tous ses groupes, c’est-à-dire des `unreadCount` de `GET /api/group-chats`. Nombres exacts, sans plafond.
- `Cache-Control: no-store`. Pas de débit : l’application la relit toutes les 5 s tant qu’elle est visible.

## Côté client

- **Pastille** : `unreadCount + (groupUnreadCount ?? 0)` (une API antérieure ne renvoie pas `groupUnreadCount`). Dans l’écran Messages, l’onglet « Conversations » montre `unreadCount` et l’onglet « Groupes » `groupUnreadCount`.
- **Création** : choisir de 2 à 24 joueurs dans `GET /api/friends/mutual` et un nom de 1 à 60 caractères. Tirer un `clientGroupId` (UUID v4, comme `clientMessageId`) pour un contenu donné : le garder pour réessayer après une erreur réseau, un `5xx` ou un `429`, et en tirer un nouveau dès que le nom ou la sélection change, ainsi qu’après un `201`.
- **Discussion** : relire la page la plus récente (sans `before`) toutes les 5 s quand l’écran est visible, et la fusionner par identifiant en gardant l’ordre de l’API, comme `mergeLatest` dans la conversation 1 à 1 ; charger l’historique plus ancien avec `before=nextCursor`.
- **Repère de lecture** : envoyer comme `through` le dernier message de la page la plus récente quand le bas de la discussion est visible, puis relire la pastille. Ignorer tout `404` de cette route : le relevé suivant dira si la discussion a disparu.
- **Envoi** : garder `clientMessageId`, le texte et `replyToId` ensemble jusqu’à la réponse, et réessayer avec les mêmes valeurs après une erreur réseau, un `5xx` ou un `429`. `400`, `404` et `409` sont des refus durables, sans réessai automatique. Avant l’envoi d’un nom ou d’un message, remplacer chaque tabulation par une espace : l’API refuse tout autre caractère de contrôle que le saut de ligne.
- **Discussion disparue** : un `404` « Discussion introuvable. » (départ depuis un autre appareil, groupe supprimé) ferme la discussion ou ses informations, abandonne les envois en attente de ce groupe et recharge la liste des groupes.
- **Départ** : demander confirmation ; `204`, ou `404` pour un départ déjà fait, abandonne les envois en attente de ce groupe et ramène à l’onglet Groupes.
- **Textes** : l’application affiche ses propres messages d’erreur, au tutoiement, choisis d’après le statut et, si besoin, le message exact de l’API. Libellés : « Groupes », « Groupe », « Membres », « Créer un groupe », « Ajouter des amis », « Quitter le groupe » ; jamais « Équipe », réservé aux équipes (#150).

## Schémas Zod

Bornes tirées de `core/services/groupChatRules.ts`.

```ts
const identifier = z.string().uuid().transform((value) => value.toLowerCase());
const distinctIds = (min: number, max: number) =>
  z.array(identifier).min(min).max(max).refine(hasDistinctPlayerIds);

const groupParams = z.object({ groupId: identifier });

// Puis isValidGroupChatCreationSelection(memberIds, req.user.sub) : son propre identifiant donne le même 400.
const createGroupBody = z.strictObject({
  clientGroupId: identifier,
  name: z.string().trim().refine(isValidGroupChatName).nullable().default(null), // facultatif
  memberIds: distinctIds(2, 24),
});
const renameGroupBody = z.strictObject({ name: z.string().trim().refine(isValidGroupChatName) });
// Puis isValidGroupChatAddition(playerIds, req.user.sub) : son propre identifiant donne le même 400.
const addMembersBody = z.strictObject({ playerIds: distinctIds(1, 24) });

const messagesQuery = z.strictObject({
  before: identifier.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});
const sendMessageBody = z.strictObject({
  clientMessageId: identifier,
  text: z.string().trim().refine(isValidGroupChatMessageText),
  replyToId: identifier.nullish().transform((value) => value ?? undefined), // facultatif
});
const readStateBody = z.strictObject({ through: identifier });

// Modification et suppression : `groupId` d’abord (« Identifiant de discussion invalide. »), puis `messageId`.
const messageParams = z.object({ groupId: z.string(), messageId: identifier });
const editMessageBody = z.strictObject({ text: z.string().trim().refine(isValidGroupChatMessageText) });
```

# Messagerie en temps réel

Un flux Server-Sent Events signale aussitôt les changements des conversations 1 à 1 et des discussions de groupe, ainsi que « en train d’écrire ». Il ne transporte que des **signaux** (identifiants), jamais de texte ni d’auteur de message : le client relit par les routes existantes, qui appliquent toutes les règles d’accès (suivi réciproque, appartenance, blocages, sanctions, arrivée dans le groupe). Seul « en train d’écrire » est affiché d’après le signal lui-même. Les relevés périodiques restent le secours : un signal manqué (flux coupé) n’est jamais rejoué, et le client relit tout à chaque (re)connexion.

Code : bus `core/ports/messageEvents.ts` et `infrastructure/events/inMemoryMessageEventBus.ts`, destinataires `core/services/messageSignals.ts`, flux `infrastructure/http/messageEventsRoutes.ts`. Une seule instance de l’API écrit les messages (le worker des défis collectifs n’y touche pas) : le bus vit en mémoire du processus. S’il y a un jour plusieurs instances, passer par `LISTEN/NOTIFY`, comme `raid_changed`. Aucune migration.

## `GET /api/messages/events`

- Session requise (`401` sinon ; `403` pour un compte sanctionné, à l’ouverture). Même modèle que `GET /api/raids/events` : réponse `200` avec `Content-Type: text/event-stream`, `Cache-Control: no-cache` et `X-Accel-Buffering: no` (Nginx ne met pas le flux en tampon), commentaire `: connecté` à l’ouverture, puis `: ping` toutes les 20 s (Nginx coupe une réponse muette au bout de 60 s). Le client tient pour coupé un flux muet depuis 45 s (deux pings manqués) : une connexion à moitié ouverte (serveur ou VPN coupé sans fermeture) le laisserait sinon attendre indéfiniment. Nginx applique à ce flux et à `/api/raids/events` un plafond de connexions par adresse distinct du reste de l’API.
- Lire le flux par `fetch` pour envoyer l’en-tête `Authorization` (`EventSource` ne le permet pas).
- 3 flux ouverts au plus par joueur : au-delà, `429` `{ "error": "Trop de flux de messagerie ouverts pour ce compte." }`. 512 au total sur l’instance : au-delà, `503` `{ "error": "Messagerie en direct temporairement indisponible." }` avec `Retry-After: 10`.
- Durée de vie : 5 minutes (`MESSAGE_STREAM_MAX_MS`). À l’échéance, le serveur écrit le commentaire `: renouvellement` puis termine la réponse normalement, et désabonne le flux. Le client, qui distingue ainsi une fin voulue d’une coupure, se reconnecte aussitôt, sans attente progressive. Raison : les droits ne sont vérifiés qu’à l’ouverture (`authenticate`). Sans échéance, un flux ouvert avec un jeton volé survivrait à la réinitialisation du mot de passe (`session_version`) et à une sanction, et continuerait de révéler qui écrit au joueur et quand. Les droits sont ainsi revérifiés au moins toutes les 5 minutes : une reconnexion avec une session révoquée reçoit `401`, un compte sanctionné `403`.
- Autres fermetures : à la déconnexion du client, à l’arrêt de l’API (`preClose`), et dès qu’une écriture est refusée par le tampon (client qui ne lit plus). Le flux est alors désabonné du bus ; le client se reconnecte de lui-même.
- Chaque signal est une ligne `data:` JSON suivie d’une ligne vide, clés dans cet ordre :

```
data: {"type":"conversation","peerId":"<uuid>"}

data: {"type":"group","groupId":"<uuid>"}

data: {"type":"groups"}

data: {"type":"typing","peerId":"<uuid>"}

data: {"type":"typing","groupId":"<uuid>","playerId":"<uuid>"}
```

| Signal | Sens |
|--------|------|
| `conversation` | Quelque chose a changé dans la conversation 1 à 1 avec `peerId` : message reçu, ou envoyé depuis un autre appareil, modifié, supprimé, lu par l’autre quand le « Vu » est permis, ou lu depuis un autre appareil. Relire la page récente et la pastille. |
| `group` | Quelque chose a changé dans ce groupe : message, modification, suppression, ajout, départ, renommage, ou lecture depuis un autre appareil. Relire la page récente, la liste des groupes et la pastille. |
| `groups` | La liste des groupes du joueur a changé sans message lisible par lui : création, ajout, départ (groupe supprimé compris). Relire la liste. |
| `typing` | L’autre joueur (1 à 1) ou `playerId` (groupe) est en train d’écrire. Afficher pendant 6 s après le dernier signal de ce joueur, retirer dès qu’un message de lui arrive. |

Un signal inconnu ou mal formé est à ignorer : d’autres types pourront s’ajouter.

## Qui reçoit quoi

Décidé par le serveur, après l’écriture validée (transaction close). Une publication ne fait jamais échouer ni attendre l’écriture : la route répond sans l’attendre et toute erreur est journalisée.

1 à 1 (la route a déjà vérifié le joueur visible et le suivi réciproque) :

- envoi (`POST /api/friends/:id/messages`), modification (`PATCH …/:messageId`), suppression (`DELETE …/:messageId`) : `conversation` à l’auteur (ses autres appareils, `peerId` = le destinataire) et au destinataire (`peerId` = l’auteur) ;
- lecture (`PUT /api/friends/:id/messages/read-state`), seulement si elle a marqué au moins un message (une conversation déjà lue, ou un repère sur son propre message, ne signale rien : le pair apprendrait sinon que l’autre vient d’ouvrir la conversation) : `conversation` au lecteur (ses autres appareils, pour la pastille) ; au pair **seulement si le « Vu » est actif chez les deux** (`readReceipts`), sinon le signal lui dirait quand l’autre a lu, ce que le réglage doit cacher ;
- `POST /api/friends/:id/typing` : `typing` au pair, si le « Vu » est actif chez les deux.

Groupes : un signal de groupe ne part que vers les **membres actuels qui voient l’auteur** (ni blocage dans un sens ou l’autre, ni compte sanctionné de part et d’autre : mêmes règles que la lecture), calculés en une requête (`IGroupChatRepository.signalRecipients`). L’auteur en fait partie (ses autres appareils).

- envoi, modification, suppression, renommage : `group` à ces membres ;
- création : `groups` à ces membres, créateur compris ;
- ajout (`POST …/members`) : `group` à ces membres (joueurs ajoutés compris) et `groups` aux joueurs ajoutés ;
- départ (`DELETE …/members/me`) : `groups` au partant, `group` aux membres restants qui le voient (aucun si le groupe a été supprimé avec son dernier membre) ;
- lecture (`PUT …/read-state`) : `group` au lecteur seul (pas de « Vu » en groupe) ;
- `POST /api/group-chats/:groupId/typing` : `typing` aux autres membres qui voient l’auteur et dont le « Vu » est actif, si celui de l’auteur l’est aussi (`typingRecipients`, même requête).

## « En train d’écrire »

`POST /api/friends/:id/typing` et `POST /api/group-chats/:groupId/typing`, sans corps ni `Content-Type`. Rien n’est stocké.

- « En train d’écrire » suit le réglage « Vu » (`readReceipts`, `PUT /api/players/me/read-receipts`), comme Instagram rattache ses trois points à l’interrupteur qui cache les confirmations de lecture : le signal ne part de A vers B que si le « Vu » est actif chez A **et** chez B, en 1 à 1 comme en groupe. Pas de réglage à part.
- `204` sans corps, avec `Cache-Control: no-store`, **que le signal parte ou non** : la réponse ne révèle pas le réglage de l’autre.
- 1 à 1 : mêmes contrôles qu’un envoi. `400` « Identifiant du joueur invalide. » (identifiant invalide ou le sien), `404` « Joueur introuvable. » (inconnu, bloqué dans un sens ou l’autre, sanctionné), `403` « Il faut vous suivre mutuellement pour discuter. » sans suivi réciproque.
- Groupe : mêmes contrôles d’appartenance que l’envoi. `400` « Identifiant de discussion invalide. », `404` « Discussion introuvable. » (groupe inconnu, ou le joueur n’en est pas ou plus membre).
- Débit : 20 par minute et par joueur (clé `req.user.sub`), chaque route son compteur. Au-delà, `429` avec le corps du limiteur ; sans conséquence pour le client, qui envoie au plus un signal toutes les 3 s et ignore les erreurs de cette route.

# Accomplissements du joueur

- `GET /api/players/me/achievements` (session requise) renvoie `{ achievements, longestRunMeters }`. Chaque objectif inclut sa progression, son seuil, son bonus et son état (`locked`, `claimable`, `claimed`). Les paliers de course portent une famille et une rareté.
- `POST /api/players/me/achievements/:id/claim` (session requise, sans corps) renvoie `{ achievementId, claimedAt, xpAwarded, newlyClaimed }`. Au réessai, le même reçu est renvoyé avec `newlyClaimed: false`, sans nouveau crédit. Un trophée inconnu donne `404` ; un trophée verrouillé donne `409` (`ACHIEVEMENT_LOCKED`).
- `GET /api/players/me/featured-achievements` renvoie `{ featuredAchievements }`. `PUT` sur la même route remplace la sélection ordonnée (`{ achievementIds }`, zéro à trois identifiants distincts) et renvoie `{ achievementIds, featuredAchievements }`. Les familles de paliers utilisent leur `familyId`. Une sélection invalide renvoie `400` et un trophée verrouillé `409`. Récupérer les points de progression d’un trophée gagné n’est pas nécessaire pour l’épingler.
- `GET /api/friends/:id` renvoie aussi `featuredAchievements` aux visiteurs autorisés à voir le profil complet. Chaque médaille expose `id`, `name`, `rarity` et la `description` de son objectif. Pour une famille, `id` reste l’identifiant de la sélection et `tierId` identifie le meilleur palier débloqué, notamment pour afficher son icône.
- Si le joueur appartient à une équipe visible pour le lecteur, `teamName` figure aussi dans le profil complet. Il est absent du profil restreint d’un compte privé et lorsque la règle de blocage de la fiche masque l’équipe.
- `GET /api/friends/:id/achievements` (session requise) renvoie la vitrine d’un autre joueur : `{ trophies, collectionSize, exploits }`. `trophies` ne liste que les trophées acquis, au meilleur palier de chaque famille, avec `id`, `name`, `description`, `rarity` et `sport` (`null` pour Toutes disciplines), de Légendaire à Commune puis par nom. `collectionSize` compte les cartes de la collection, une par famille de paliers. `exploits` contient `longestDistance` et `biggestClimb` (`{ sport, value }` en mètres sur une sortie, ou `null`), `bestWeeklyStreak` (meilleure série de semaines consécutives avec au moins une sortie) et `questsCompleted` (nombre de défis du jour réussis). La route est réservée aux abonnés du joueur, et à ses amis réciproques si son compte est privé : sinon `403`. Son propre identifiant (lire `/api/players/me/achievements`) ou un identifiant invalide donne `400` ; un joueur inconnu, banni, suspendu ou bloqué (dans un sens ou dans l’autre) donne `404`. La réponse n’expose ni progression, ni points de progression à récupérer, ni date d’obtention, et porte `Cache-Control: no-store`.
- Les distances et durées utilisent les valeurs enregistrées côté serveur. Les jours et mois de pratique sont comptés en UTC, et les semaines commencent le lundi en UTC ; les séries et la diversité mensuelle retiennent le meilleur résultat historique. Le semi-marathon est un palier propre à 21 100 m : les anciens reçus du 20 km restent valides.
- **Matinal du bitume** et **Marche digestive** utilisent l’heure de fin en `Europe/Paris` (heure d’été comprise). Le premier exige une course terminée avant 7 h ; le second une marche de 20 à 40 minutes actives terminée entre 18 h inclus et 22 h exclu. Les activités historiques avec une heure de fin comptent.

# Récompenses de progression (#168)

- Le catalogue est dans `apps/api/src/core/services/rewards.ts`. Quatre emplacements : le cadre d’avatar (`frame`), la bannière de profil (`banner`), la palette de couleurs (`palette`) et le marqueur de position de la carte d’enregistrement (`marker`). Les cadres ont deux sources : le niveau (`frame-level-5`, `10`, `20`, `30`, `50`, `75`, `100`) et les objectifs communs atteints (`frame-objectives-1`, `5`, `15`). Un objectif commun atteint est un défi collectif `completed`, de cycle ou créé par l’administration, auquel le joueur a contribué, y compris après que l’objectif a été atteint.
- Bannières : `banner-france` se débloque avec un objectif national atteint. Chaque événement de l’administration atteint (défi sans cycle) ajoute sa propre bannière, `banner-event-<identifiant du défi>`, nommée d’après l’événement et illustrée par son image. Les deux anciens défis nationaux, antérieurs aux cycles et donc sans code de cycle, comptent comme nationaux, jamais comme des événements.
- Palettes : une par région, `palette-region-<code INSEE de la région>` (13 régions de métropole, liste dans `apps/api/src/core/services/regions.ts`, vérifiée contre les contours des défis régionaux). Elle se débloque en contribuant à un défi collectif de cycle de cette région dont l’objectif est atteint, contribution tardive comprise. La palette ne change que les couleurs d’accent de l’application, sur l’appareil : le serveur n’enregistre pas ce choix et ne le montre à personne.
- Marqueurs : `marker-regions-2` (Balise), `marker-regions-5` (Comète) et `marker-regions-13` (Boussole d’or, les 13 régions) se débloquent au nombre de régions différentes dont un défi collectif de cycle atteint a reçu une contribution du joueur. Comme la palette, le marqueur se choisit sur l’appareil et n’est montré à personne.
- Rien n’est enregistré au déblocage : l’état se recalcule à chaque lecture depuis `players.level` et `raid_contributions`. Seuls les choix équipés sont stockés : `players.equipped_frame` (migration `035_recompenses.sql`) et `players.equipped_banner` (migration `036_recompenses_banniere.sql`).
- `GET /api/rewards` (session requise, `Cache-Control: no-store`) renvoie `{ rewards, equipped }` propres au joueur : le catalogue fixe, puis les bannières de ses événements atteints, du plus récent au plus ancien. Chaque récompense expose `id`, `slot` (`frame`, `banner`, `palette` ou `marker`), `name`, `description` (sa condition), `rarity`, `unlocked`, `progress` (plafonné à `target`) et `target`. Une bannière d’événement ajoute `imageUrl` (`/api/raids/:id/image?v=…`, lisible sans session) quand l’événement a une image. `equipped` vaut `{ frame, banner }` (`null` pour un emplacement vide).
- `PUT /api/rewards/equipped` avec un ou deux emplacements, par exemple `{ "frame": "frame-level-5" }`, `{ "banner": "banner-france" }` ou `{ "banner": null }` pour retirer la bannière, renvoie `{ equipped }`. Un corps vide, un identifiant inconnu ou d’un autre emplacement, ou une clé en trop donne `400` (« Récompense invalide. ») ; une récompense verrouillée donne `409` `{ "code": "REWARD_LOCKED", "error": "Récompense verrouillée." }`. Rien n’est enregistré si l’un des emplacements est refusé. Une palette ou un marqueur ne s’équipe pas par cette route : les clés `palette` et `marker` donnent `400`. L’application garde ces choix sur l’appareil et, à l’ouverture d’une session, vérifie par `GET /api/rewards` que le compte les possède ; sinon elle revient à la palette Lime Frost ou au marqueur par défaut.
- Le cadre équipé est public : `equippedFrame` (`string | null`) accompagne le joueur dans `GET /api/players/me`, les listes de joueurs (`PUBLIC_COLUMNS`), le profil public, y compris restreint, l’interlocuteur de la boîte de réception et les membres d’une équipe. Il n’est pas revérifié à la lecture : un cadre reste équipé si son objectif ne compte plus (défi supprimé par l’administration).
- La bannière n’accompagne que le profil public complet : `GET /api/friends/:id` ajoute `banner` (`{ id, name, imageUrl }`, `imageUrl` à `null` sans image) quand le joueur en a équipé une, jamais dans une réponse `restricted: true`. Elle est revérifiée à la lecture : une bannière dont l’événement a été supprimé disparaît du profil sans changer `equipped`.

# Bibliothèque de parcours

- Chaque sortie GPS enregistrée (`POST /api/activities`) est rattachée au parcours du même sport qu’elle suit : départ et arrivée à moins de 200 m, distance à ±15 % et tracé à moins de 100 m (distance de Hausdorff). Sinon elle crée un parcours non publié. La natation et les sorties de moins de 1 km sont ignorées. Au démarrage, l’API rattache les sorties plus anciennes.
- Un parcours communautaire est publié dès que 3 joueurs différents l’ont fait. Aucun joueur n’est nommé : comptes privés compris, seuls les nombres de personnes et de passages sont exposés.
- Un itinéraire balisé importé d’OpenStreetMap (licence ODbL) est publié dès son enregistrement, sans aucun passage : `source` vaut alors `imported` et `name` donne le nom de l’itinéraire. `npm --prefix apps/api run routes:import` remplit la bibliothèque dans un rayon de 100 km autour d’Amiens (`--radius-km`, `--center`), écrit les GPX dans `.gpx-import/` et ne duplique rien au réimport (`import_ref`). Sur une base existante, appliquer `037_route_library_imports.sql`.
- Tracé public (#120) : un parcours communautaire part de chez la personne dont la sortie l’a créé. L’API n’en renvoie que le tracé hors des disques masqués autour de son départ et de son arrivée, tirés comme ceux de sa [carte des sorties](#carte-des-sorties-120) : même graine, et son rayon `trackMaskMeters`, 200 m au moins, que sa carte soit montrée ou cachée. À partir de 200 m, ce sont donc les disques que voient ses abonnés. Ce tracé est calculé une fois et gardé (`public_track`, `public_start`, `public_mask_meters` de `library_routes`), à la création du parcours puis à chaque changement de rayon de cette personne ; au démarrage, l’API retrouve l’auteur des parcours enregistrés par une version antérieure, calcule le tracé public de ceux qui n’en ont pas et rattrape les changements manqués. Le recalcul partage le verrou des rattachements : un parcours créé pendant un changement de rayon est recalculé avec le nouveau. Moins de 200 m visibles : le parcours n’est ni listé ni ouvert. Le tracé exact ne sert qu’à reconnaître les sorties suivantes. Un itinéraire importé est entier. Sur une base existante, appliquer `039_bibliotheque_masquee.sql` : les parcours communautaires restent cachés jusqu’au redémarrage de l’API. Chaque tracé public garde la version des proportions du masquage qui l’a calculé (`public_mask_version`, `MASK_GEOMETRY_VERSION` de `trackPrivacy.ts`) : quand elles changent, comme en #210, le démarrage de l’API recalcule tous les tracés publics, qui restent affichés avec l’ancien masquage jusque-là. Appliquer `041_masquage_proportionne.sql` avant de relancer l’API.
- Parcours partagé (#203) : un joueur publie une de ses sorties GPS éligibles (au moins 1 km, hors natation) sous un nom de son choix, sans attendre 3 joueurs. Le parcours est publié aussitôt avec `source` `published`, masqué comme ses parcours communautaires (#213) : même graine, et le rayon de sa carte, 200 m au moins, recalculé quand il le change. `0` (« Aucun ») publie le tracé entier, qui le reste (`publish_mask_meters` de `library_routes` à `0`). Une seule distance pour tous ses parcours masqués : deux rayons tireraient deux disques indépendants, dont les cercles croisés resserreraient le départ. De #210 à #213, l’auteur choisissait une distance de 50 m à 1 km, gardée ensuite : au démarrage, l’API recalcule ces parcours avec le rayon de sa carte. Le parcours est publié sans nommer son auteur : l’API ne garde l’auteur que pour le retrait, et seul lui lit `mine: true`. Ses distance, dénivelé et durée sont ceux de la sortie, arrondis à 100 m, 10 m et 5 min (`publishedRouteMeasures`) : à l’unité près, ils désigneraient la sortie que les abonnés de l’auteur voient dans leur fil ; `playerCount` et `completionCount` valent `0` : un parcours partagé n’est jamais proposé au rattachement des sorties, et une sortie qui le suit rejoint ou crée un parcours communautaire. Il est caché tant que son auteur est banni ou suspendu, et disparaît avec son compte. Un joueur publie 20 parcours au plus. Sur une base existante, appliquer `040_parcours_publies.sql` avant de relancer l’API.
- `GET /api/routes?lat=…&lng=…&radiusKm=…&sport=…&sort=…` (session requise) renvoie `{ routes }` : les parcours publiés dont le départ visible est dans le rayon (`2`, `5`, `10`, `25` ou `50` km, `10` par défaut), 50 au plus. `sport` est facultatif (tous les sports sauf `swim`). `sort` choisit l’ordre, appliqué avant la limite : `nearest` (par défaut, départ visible le plus proche d’abord), `shortest` ou `longest` (`distanceMeters` croissante ou décroissante) et `popular` (`playerCount` puis `completionCount` décroissants, donc les itinéraires importés sans passage en dernier) ; à égalité, le départ le plus proche passe en premier. Chaque parcours expose `id`, `activityType`, `name` (`null` pour un parcours communautaire), `source` (`community`, `imported` ou `published`), `mine` (`true` pour un parcours que le joueur connecté a partagé), `trace` (morceaux visibles du tracé public, dans le sens du parcours, chacun d’au moins deux positions `[longitude, latitude]` ; un seul pour un itinéraire importé), `coordinates` (le plus long de ces morceaux, pour les versions de l’application antérieures à #120), `distanceMeters`, `elevationGainMeters` et `medianDurationSeconds` (médianes des passages), `isLoop`, `playerCount`, `completionCount`, `difficulty` (`easy`, `medium`, `hard`) et `distanceFromOriginMeters` (jusqu’au premier point visible). Une position, un rayon, un sport ou un tri invalide donne `400`.
- `GET /api/routes/:id` (session requise) renvoie la fiche d’un parcours publié, avec les mêmes champs sans `distanceFromOriginMeters` ; un parcours inconnu, non publié ou sans tracé public donne `404`.
- `GET /api/activities/:id/route-preview?maskMeters=…` (session requise, `Cache-Control: no-store`) renvoie `{ trace }`, le tracé exact que verraient les autres joueurs si le propriétaire publiait cette sortie, calculé par le serveur, seul à connaître la graine. `maskMeters` vaut `0` (« Aucun ») ou le rayon de sa carte, 200 m au moins ; absent (versions antérieures à #210), ou plus petit (une application de #210 présélectionne la carte, 50 ou 100 m compris), ce rayon s’applique, qui cache davantage. Une valeur hors de la liste `0`, `50`, `100`, `200`, `500`, `1000` donne `400` ; une valeur plus grande (application de #210, ou carte réduite depuis un autre appareil) donne `409` `ROUTE_MASK_CHANGED`, dont le message nomme la distance qui s’applique (#213), plutôt qu’un tracé qui cacherait moins que demandé. Autres erreurs : `404` pour la sortie d’un autre joueur ou inconnue, `422` `ROUTE_NOT_ELIGIBLE`, `409` `ROUTE_ALREADY_PUBLISHED` (avec `routeId`), `422` `ROUTE_TOO_SHORT_VISIBLE` quand il resterait moins de 200 m visibles : avec `maskMeters`, son message invite à choisir « Aucun », qui laisse publier toute sortie éligible.
- `POST /api/routes` (session requise, 10 par minute) avec `{ activityId, name, maskMeters }` publie la sortie et renvoie `201` `{ id }`. `maskMeters` est facultatif et suit les mêmes règles que pour l’aperçu (`400` hors de la liste, `409` `ROUTE_MASK_CHANGED` pour une distance plus grande que celle de la carte) ; absent, le rayon de la carte s’applique, 200 m au moins. Le nom est ramené à des espaces simples et doit compter de 3 à 60 caractères, dont au moins une lettre ou un chiffre, sans caractère de contrôle ni de format (direction du texte, largeur nulle ; seul U+200D, qui compose les émojis, est permis) : `400` `INVALID_ROUTE_NAME`. Mêmes refus que l’aperçu, plus `409` `ROUTE_PUBLISH_LIMIT` au-delà de 20 parcours publiés.
- `DELETE /api/routes/:id` (session requise) retire un parcours que le joueur a publié (`204`). Celui d’un autre joueur ou un parcours communautaire donne `404`, comme un parcours inconnu.

# Notifications

- `GET /api/notifications?limit=…` (session requise) renvoie `{ notifications, unreadCount }`, la plus récente en premier (30 par défaut, 50 au plus). `unreadCount` compte toutes les non lues visibles, au-delà de la page. `PUT /api/notifications/read-state` avec `{ ids?, read }` marque lues ou non lues ses propres notifications visibles (toutes sans `ids`) et renvoie le nouveau `unreadCount`. Seul le suivi d’un auteur banni ou suspendu est masqué : voir plus bas.
- Chaque notification expose `id`, `type`, `createdAt` et `read`. Un suivi (`follow`) ajoute `actor` (`id`, `username`, `level`, `avatarUrl`) et `followingBack`. Un événement de jeu n’a pas d’auteur et ajoute `data` :
  - `raid_started` : `{ raidId, bossName, national }`. Il est envoyé à l’ouverture d’un cycle de défis collectifs : à tous les joueurs pour le défi national, et pour un défi régional aux joueurs dont la dernière sortie GPS est partie de la région. Un défi recréé après sa fin n’est pas annoncé.
  - `raid_defeated` : `{ raidId, bossName, xp }`. Chaque joueur crédité de la récompense de l’objectif collectif atteint le reçoit, dans la transaction qui crédite ses points de progression (`xp`).
  - `quest_completed` : `{ questId, xp, trophies }`. Il est envoyé quand un défi du jour est validé, par preuve GPS ou par une nage importée. `trophies` liste les trophées (`id`, `name`) dont le défi du jour a atteint l’objectif.
  - `achievement` : `{ trophy: { id, name } }`. Il est envoyé quand une sortie enregistrée ou une première contribution à un défi collectif atteint l’objectif d’un trophée. Le trophée reste à réclamer depuis le profil.
  - `team_invitation` : `{ invitationId, teamName }` ; `duel_received` et `duel_selected` : `{ duelId, teamName }` ; `duel_closed` : `{ duelId }`. Destinataires, moments d’envoi et dédoublonnage : voir « Équipes et duels ».
  - `reward_unlocked` : `{ reward: { id, name } }`, dédoublonnée par l’identifiant de la récompense. Un cadre de niveau est notifié dans la transaction du gain de points de progression qui fait franchir le niveau (sortie, défi du jour, trophée réclamé ou récompense d’un défi collectif) ; un cadre d’objectifs communs, une bannière, une palette ou un marqueur dans la transaction du lot de contribution qui fait franchir le seuil, à chaque contributeur du défi que ce lot fait atteindre, ou au seul auteur d’une contribution arrivée après l’objectif. Un seuil déjà franchi avant la mise en ligne n’est pas notifié.
- `bossName` garde le nom du défi collectif au moment de l’envoi, mais l’application ne l’affiche plus : elle montre « Un nouveau défi collectif national commence ! », « Un nouveau défi collectif commence dans ta région ! » ou « Objectif collectif atteint ! », suivi des points gagnés. Le nom d’un trophée (`trophy.name`, `trophies[].name`) est figé à l’envoi, mais `GET /api/notifications` le remplace par le nom actuel du catalogue, relu par identifiant (`withCurrentTrophyNames`, ancien palier du 20 km compris) ; un identifiant absent du catalogue garde le nom stocké. Renommer un trophée ne demande donc aucune migration.
- Un même événement (défi collectif, défi du jour, trophée, invitation d’équipe, duel) ne notifie qu’une fois par joueur, même rejoué. Une notification qui ne peut pas être enregistrée ne fait jamais échouer la sortie ou le défi du jour qui la déclenche.
- Le suivi d’un auteur banni ou suspendu est masqué, pastille comprise : il n’est ni listé (filtre avant la limite), ni compté dans `unreadCount`, ni modifié par `read-state`, même nommé dans `ids`, et revient dans le même état à la levée de la sanction. Un événement de jeu n’a pas d’auteur : il n’est jamais masqué.
## Notifications push Android

Disponible sur une API avec `FCM_PROJECT_ID` configuré. Ces routes ne modifient pas les notifications internes ou leur état de lecture.

| Route | Contrat |
| --- | --- |
| `GET /api/push/preferences` | JWT ; renvoie `messages`, `quests`, `raids`, `messageSender` et `messageContent`, booléens initialement désactivés. |
| `PATCH /api/push/preferences` | JWT ; applique les seules préférences fournies. `messageSender` autorise l’ajout du nom de l’expéditeur au titre du push d’un message privé. `messageContent` y ajoute, avec `messageSender` seulement, le champ `messages` : les 5 derniers messages non lus et non supprimés de cet ami (`[{ text, sentAt }]`, du plus ancien au plus récent, 120 caractères chacun, `sentAt` en millisecondes), lus au moment de l’envoi. Couper `messages` ou `messageSender` coupe aussi `messageContent`, dans la même requête. |
| `PUT /api/push/installations/:installationId` | JWT ; reçoit `secret` (64 hexadécimaux), `token`, `channels`, `bindingId` (génération attendue, `null` à la première inscription) et `nextBindingId` (génération voulue, stable durant un renouvellement). Renvoie `bindingId` ou `409` si l’association n’est plus valide. |
| `DELETE /api/push/installations/:installationId` | JWT et preuve de l’installation ; retire uniquement la génération courante du compte. Corps : `secret`, `bindingId`, `replacementId`. |
| `POST /api/push/installations/:installationId/revoke` | Même preuve et même corps ; autorise uniquement la révocation de la génération fournie sans JWT, pour la déconnexion hors ligne. |
| `POST /api/push/installations/:installationId/rotate` | Corps : `secret`, `bindingId`, `token`. Renouvelle le jeton de cette génération sans changer de compte ni de droits. |
| `GET /api/push/events/:eventId/target` | JWT ; renvoie `{ category: "messages", peerId }`, `{ category: "raids", raidId }` ou `{ category: "quests" }`. Un défi collectif indisponible bascule vers Défis. Un événement absent, d’un autre compte ou une conversation désormais inaccessible renvoie `404`. |

# Équipes et duels

Un joueur appartient à une seule équipe à la fois. Ses membres se mesurent chaque semaine au classement hebdomadaire, sur le sport choisi par le capitaine, et deux équipes s’affrontent en duel sur la distance cumulée de leurs participants confirmés (#150). Règles métier : `apps/api/src/core/entities/team.ts` et `duel.ts`, `core/services/teamWeek.ts`, `duelRules.ts` et `canSeeTeamDistance` (`profileVisibility.ts`) ; services `teamService.ts` et `duelService.ts`, routes `infrastructure/http/teamRoutes.ts` et `duelRoutes.ts`. Garanties de stockage (transactions, verrous, filtres) : ports `core/ports/teamRepository.ts` et `duelRepository.ts`. Schéma : section 11 de `database/init.sql`, migrations `030_equipes_duels.sql` et `031_team_profile.sql` pour une base existante.

**Points d’équipe (#199).** Chaque duel clos rapporte des points d’équipe aux deux équipes, cumulés sans limite de temps dans un classement général (`GET /api/teams/leaderboard`). Une nouvelle équipe part de 0. Barème (`core/services/duelPoints.ts`) : le gagnant marque `100 + 2 × (participants − 1)` ; le perdant marque selon son effort, `min(gagnant − 1, ⌊gagnant × 0,8 × sa distance / distance du gagnant⌋)`, toujours moins que le gagnant ; en cas d’égalité, chaque équipe marque la moitié des points de la victoire (arrondie à l’inférieur), et rien à 0 contre 0. Les sorties simulées (GPS de développement) ne comptent pas dans un duel. Seuls les duels démarrés après la mise en place des points en rapportent (`duels.awards_points`) : aucun rattrapage des duels plus anciens. Une équipe n’a qu’un duel ouvert (`proposed`, `preparing` ou `active`) à la fois.

## Règles communes

- **Session** : chaque route exige `Authorization: Bearer <jeton>`. Sans jeton valide : `401` `{ "error": "Authentification requise" }`. Compte banni ou suspendu : `403` avec le corps de la sanction, comme ailleurs (`{ "code": "ACCOUNT_BANNED", "error": "…" }` ou `{ "code": "ACCOUNT_SUSPENDED", "error": "…", "suspendedUntil": "…" }`, `suspendedUntil` valant `null` pour une suspension sans fin).
- **Identité** : le joueur est toujours celui du jeton (`req.user.sub`), jamais un identifiant du corps ou d’un en-tête. Les routes `/api/teams/me…` visent l’équipe du joueur authentifié ; le profil public `GET /api/teams/:teamId` n’expose que les champs d’identité de l’équipe et applique la même règle de blocage que la découverte.
- **Cache** : les réponses portent `Cache-Control: no-store`, photo d’équipe comprise, pour revérifier les droits à chaque lecture.
- **Validation** (schémas en fin de section) : corps en `z.strictObject` (un champ inconnu donne `400`), paramètres d’URL et requête en `z.object`. Les identifiants sont des UUID, convertis en minuscules ; les identifiants renvoyés sont en minuscules. Sports : `walk`, `run`, `trail`, `bike`, `mtb`, `hike`, `swim`, `cross-country-ski` (`ACTIVITY_TYPES`). Un paramètre d’URL invalide l’emporte sur un corps invalide. Chaque route a un message `400` fixe, donné avec elle.
- **Routes sans corps** (`POST …/accept`, `POST …/decline`, `PUT /api/duels/:id/confirmation` et tous les `DELETE`) : envoyer la requête sans corps ni en-tête `Content-Type`. Fastify refuse en `400` un corps vide annoncé comme JSON ; un corps envoyé quand même est ignoré.
- **Erreurs** : `{ "error": "<message>" }`, précédé d’un `code` quand l’erreur en a un (`{ "code": "NOT_CAPTAIN", "error": "Action réservée au capitaine." }`). Les messages sont en français, avec l’apostrophe typographique (’), et peuvent s’afficher tels quels. Chaque route liste ses erreurs dans l’ordre de ses contrôles : seule la première rencontrée est renvoyée.
- **Débit** : limites par joueur (`keyGenerator: (req) => req.user.sub`, `hook: 'preHandler'`, donc après `authenticate`), avec un compteur par route : `POST /api/teams` 5 par heure, `POST /api/teams/me/invitations` 30 par heure, `POST /api/duels` 10 par heure, `GET /api/teams?search=` 30 par minute, `GET /api/teams/leaderboard` 30 par minute, `PUT /api/teams/me/name` 30 par minute, `PUT` et `DELETE /api/teams/me/avatar` 20 par minute, et 30 par minute pour chacune des autres routes d’écriture (`PUT`, `DELETE`, `POST …/accept` et `…/decline`). Les autres lectures ne sont pas limitées. Le compteur passe avant la validation de la requête (paramètres d’URL, recherche et corps) : une requête authentifiée compte même si la route la refuse ensuite (`400`, `403`, `404` ou `409`), d’où la validation faite par l’application avant l’envoi. Au-delà : `429` avec le corps du limiteur, en anglais (`{ "statusCode": 429, "error": "Too Many Requests", "message": "Rate limit exceeded, retry in 1 minute" }`, durée variable) et l’en-tête `retry-after` en secondes ; l’application affiche son propre message.
- **Dates** : ISO 8601 en UTC, avec millisecondes (`2026-12-07T00:00:00.000Z`). L’application les affiche dans le fuseau de l’appareil.
- **Distances** : mètres entiers. Elles additionnent les distances enregistrées des sorties, arrondies au mètre à l’enregistrement. Une sortie rejouée avec le même `clientActivityId` compte une fois. Les sorties simulées (`origin: "simulation"`, en développement seulement) comptent, comme au classement entre amis.
- **Joueurs masqués** : un compte banni ou suspendu (sanction en cours) et un joueur bloqué dans un sens ou dans l’autre n’apparaissent dans aucune liste de ces routes (filtre avant la limite), et une action qui le vise répond comme pour un joueur inconnu. Rien n’est supprimé : tout revient à la levée de la sanction ou du blocage. Un blocage ne change pas l’appartenance : deux coéquipiers qui se bloquent disparaissent seulement des vues d’équipe l’un de l’autre.
- **Jamais renvoyé** : coordonnées, tracé, identifiant ou détail de sortie, e-mail, liste ou contribution individuelle de l’équipe adverse.

## Codes d’erreur

| Code | Statut | Message (`error`) |
| --- | --- | --- |
| `NO_TEAM` | 404 | Tu ne fais partie d’aucune équipe. |
| `NOT_CAPTAIN` | 403 | Action réservée au capitaine. |
| `ALREADY_IN_TEAM` | 409 | Tu fais déjà partie d’une équipe. |
| `PRIVATE_ACCOUNT` | 403 | Ce compte est privé : seuls ses amis réciproques peuvent l’inviter. |
| `ALREADY_MEMBER` | 409 | Ce joueur fait déjà partie de ton équipe. |
| `TEAM_FULL` | 409 | L’équipe est complète (20 membres au plus). |
| `ALREADY_INVITED` | 409 | Ce joueur a déjà une invitation en attente de ton équipe. |
| `TOO_MANY_INVITATIONS` | 409 | Ton équipe a déjà 20 invitations en attente. |
| `NOT_ENOUGH_MEMBERS` | 409 | Ton équipe n’a pas assez de membres pour ce nombre de participants. |
| `TEAM_DUEL_ALREADY_OPEN` | 409 | Ton équipe a déjà un duel en cours. |
| `OPPONENT_DUEL_ALREADY_OPEN` | 409 | Cette équipe a déjà un duel en cours. |
| `DUEL_NOT_PROPOSED` | 409 | Ce duel n’attend plus de réponse. |
| `DUEL_NOT_PREPARING` | 409 | Ce duel n’est pas en préparation. |
| `SELECTION_TOO_LARGE` | 409 | La sélection dépasse le nombre de participants du duel. |
| `NOT_SELECTED` | 409 | Tu ne fais pas partie de la sélection de ce duel. |
| `DUEL_NOT_CANCELLABLE` | 409 | Ce duel ne peut plus être annulé. |

Sans code (`{ "error": "…" }` seul) : les `404` « Joueur introuvable. », « Invitation introuvable. », « Équipe introuvable. » et « Duel introuvable. », et le `400` propre à chaque route.

## Objets renvoyés

```ts
type Sport = 'walk' | 'run' | 'trail' | 'bike' | 'mtb' | 'hike' | 'swim' | 'cross-country-ski';
type TeamRole = 'captain' | 'member';

/** Joueur : les champs des autres listes de joueurs, recopiés un par un (jamais tout l’objet du dépôt). */
interface TeamPlayer {
  id: string;
  username: string;
  level: number;
  experience: number; // points de progression
  createdAt: string;
  avatarUrl: string | null; // « /api/players/:id/avatar?v=… », null sans photo
  practicedSport: string | null; // sport du profil (PRACTICED_SPORTS), null s’il n’est pas renseigné
  accountVisibility: 'public' | 'private';
  equippedFrame: string | null; // cadre d’avatar équipé (#168), null sans cadre
}

interface TeamSportSchedule {
  current: Sport; // sport de la semaine en cours
  next: { sport: Sport; startsAt: string } | null; // changement programmé ; startsAt : lundi suivant, 00:00 UTC
}

/** Mon équipe : GET /api/teams/me, création, acceptation d’une invitation. */
interface MyTeam {
  id: string;
  name: string;
  avatarUrl: string | null; // `/api/teams/:teamId/avatar?v=...`, null sans photo
  createdAt: string;
  myRole: TeamRole;
  nameEditableAt: string | null; // prochaine modification permise, null si disponible maintenant
  avatarEditableAt: string | null; // prochaine modification permise, null si disponible maintenant
  maxMembers: 20;
  sport: TeamSportSchedule;
  points: number; // points d’équipe cumulés (#199), 0 pour une nouvelle équipe
  rank: number | null; // rang au classement général, ex æquo au même rang ; null pour une équipe fermée
  hasOpenDuel: boolean; // un duel qui engage l’équipe (preparing, active, ou proposed par elle ; hors délai exclu) : pas de nouveau duel
  members: { player: TeamPlayer; role: TeamRole; joinedAt: string; isMe: boolean }[];
}

/** Autre équipe : recherche d’un adversaire, invitation reçue. */
interface TeamSummary {
  id: string;
  name: string;
  avatarUrl: string | null;
  memberCount: number; // membres non sanctionnés, ceux que compte le plafond de 20
  sport: Sport; // sport de la semaine en cours
}

/** Profil d'équipe consultable ; ne contient aucune donnée individuelle des membres. */
interface TeamProfile {
  id: string;
  name: string;
  avatarUrl: string | null;
  createdAt: string;
  memberCount: number;
  sport: Sport;
  points: number; // mêmes champs que MyTeam (#199)
  rank: number | null;
  hasOpenDuel: boolean;
}

/** Classement général des équipes : GET /api/teams/leaderboard (#199). */
interface TeamRanking {
  teams: { rank: number; team: TeamSummary; points: number; wins: number; draws: number; losses: number }[];
  me: { rank: number; points: number } | null; // équipe du lecteur, même hors des lignes ; null sans équipe
}

interface TeamLeaderboard {
  week: { start: string; end: string }; // du lundi 00:00 UTC inclus au lundi suivant 00:00 UTC exclu
  sport: Sport;
  entries: {
    rank: number;
    isMe: boolean;
    player: TeamPlayer;
    role: TeamRole;
    distanceMeters: number;
    activityCount: number;
  }[];
  unranked: { player: TeamPlayer; role: TeamRole }[]; // « Distance privée »
}

interface SentTeamInvitation {
  id: string;
  createdAt: string;
  player: TeamPlayer; // joueur invité
}

interface ReceivedTeamInvitation {
  id: string;
  createdAt: string;
  team: TeamSummary;
  inviter: TeamPlayer; // capitaine au moment de l’envoi
}

type DuelStatus = 'proposed' | 'preparing' | 'active' | 'syncing' | 'closed' | 'declined' | 'cancelled';
type DuelSide = 'challenger' | 'challenged';

interface Duel {
  id: string;
  status: DuelStatus; // statut présenté, dérivé à l’instant de la réponse
  sport: Sport;
  participantCount: number; // participants confirmés exigés de chaque côté, 1 à 20
  createdAt: string;
  pendingUntil: string | null; // échéance de la réponse (proposed) ou du départ (preparing), sinon null
  answeredAt: string | null; // acceptation ou refus du capitaine défié
  startsAt: string | null; // ces trois bornes sont renseignées à partir du départ (active), null avant
  competitionEndsAt: string | null;
  syncEndsAt: string | null;
  finishedAt: string | null; // clôture, refus ou annulation ; null pour un duel ouvert
  myTeam: {
    id: string;
    name: string;
    side: DuelSide; // challenger : l’équipe qui a proposé le duel
    selectedCount: number;
    confirmedCount: number;
    distanceMeters: number | null; // total de ce côté à partir du départ, null avant
  };
  opponent: {
    id: string;
    name: string;
    avatarUrl: string | null; // photo publique de l’équipe adverse (GET /api/teams/:id/avatar)
    confirmedCount: number;
    distanceMeters: number | null;
  };
  me: {
    role: TeamRole | null; // rôle actuel dans l’équipe de son côté ; null s’il l’a quittée
    selected: boolean;
    confirmed: boolean;
    contributionMeters: number | null; // participant confirmé d’un duel active, syncing ou closed ; sinon null
  };
  result: {
    winnerTeamId: string | null;
    draw: boolean;
    points: { myTeam: number; opponent: number } | null; // #199 ; null pour un duel démarré avant
  } | null; // closed seulement
  lineup?: { player: TeamPlayer; confirmed: boolean }[] | null; // absent de la liste des duels
  opponentLineup?: { player: TeamPlayer | null; alias: string | null; confirmed: boolean }[] | null; // idem
}
```

- `myTeam` est l’équipe du côté du lecteur : celle de sa participation s’il est sélectionné, même après avoir changé d’équipe, sinon son équipe actuelle. `opponent` est l’autre.
- `selectedCount` et `confirmedCount` comptent tous les joueurs sélectionnés et confirmés de ce côté, y compris ceux que `lineup` n’affiche pas.
- `winnerTeamId` et `draw` sont les mêmes pour les deux côtés : `{ "winnerTeamId": "<équipe gagnante>", "draw": false }`, ou `{ "winnerTeamId": null, "draw": true }` pour une égalité. `points` suit le point de vue du lecteur, comme `myTeam` et `opponent`.
- `lineup` est absent de `GET /api/duels` et toujours présent dans le détail et dans les réponses des écritures : la sélection du côté du lecteur, joueurs masqués écartés, par pseudo (casse ignorée) puis identifiant, ou `null` si le lecteur n’est plus membre de l’équipe de son côté.
- `opponentLineup` suit les mêmes règles (présence, filtres, ordre, `null`) pour la sélection adverse. Un compte public y figure avec son profil et `alias: null` ; un compte privé avec `player: null` et un alias `user-` suivi de 10 chiffres hexadécimaux, tiré du duel et du joueur : stable dans un duel, différent d’un duel à l’autre. Jamais l’identifiant d’un compte privé, ni la distance d’un participant adverse.

## Équipes

### `GET /api/teams/me`

- Tout joueur. `200` `{ "team": null }` sans équipe, sinon `{ "team": MyTeam }`.
- `avatarUrl` est le chemin versionné de la photo d’équipe ou `null`. `nameEditableAt` et `avatarEditableAt` sont les prochaines dates permises, ou `null` si le champ peut changer maintenant.
- `members` : le lecteur et les membres actuels qu’il peut voir, le capitaine en tête, puis par pseudo (casse ignorée), puis par identifiant. La liste peut ne montrer aucun capitaine (capitaine bloqué ou sanctionné). Aucune distance ici.
- Exemple, vu par Lea, capitaine :

  ```json
  {
    "team": {
      "id": "6f1c2a90-3b1e-4d7a-9c5e-2f8b7a1d4e60",
      "name": "Les Foulées",
      "avatarUrl": null,
      "createdAt": "2026-11-02T18:04:11.532Z",
      "myRole": "captain",
      "nameEditableAt": null,
      "avatarEditableAt": null,
      "maxMembers": 20,
      "sport": { "current": "run", "next": { "sport": "trail", "startsAt": "2026-12-07T00:00:00.000Z" } },
      "members": [
        {
          "player": { "id": "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71", "username": "Lea", "level": 8, "experience": 7250, "createdAt": "2026-09-14T08:12:45.000Z", "avatarUrl": "/api/players/1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71/avatar?v=1764320400000", "practicedSport": "run", "accountVisibility": "public" },
          "role": "captain",
          "joinedAt": "2026-11-02T18:04:11.532Z",
          "isMe": true
        },
        {
          "player": { "id": "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d", "username": "Hugo", "level": 5, "experience": 4120, "createdAt": "2026-10-02T17:40:00.000Z", "avatarUrl": null, "practicedSport": null, "accountVisibility": "public" },
          "role": "member",
          "joinedAt": "2026-11-03T07:31:58.004Z",
          "isMe": false
        },
        {
          "player": { "id": "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a", "username": "Zoe", "level": 6, "experience": 5600, "createdAt": "2026-10-20T06:55:13.000Z", "avatarUrl": null, "practicedSport": "trail", "accountVisibility": "private" },
          "role": "member",
          "joinedAt": "2026-11-20T21:10:42.731Z",
          "isMe": false
        }
      ]
    }
  }
  ```

### `GET /api/teams/leaderboard`

- Tout joueur authentifié, avec ou sans équipe. Paramètre `limit` facultatif, de 1 à 50 (50 par défaut). `200` `TeamRanking` : équipes non fermées par points décroissants, puis par l’heure à laquelle elles ont atteint leur total (la première devant), puis identifiant. `rank` est un rang de compétition sur toutes les équipes non fermées (ex æquo au même rang, le suivant saute) ; une équipe cachée par la règle de blocage est retirée des lignes sans décaler les rangs des autres. `wins`, `draws` et `losses` comptent les duels qui ont rapporté des points.
- Erreurs : `400` « Limite invalide. ». Débit : 30 par minute.

### `GET /api/teams/:teamId`

- Tout joueur authentifié. Renvoie `{ "team": TeamProfile }` : nom, photo versionnée, date de création, nombre de membres non sanctionnés, sport courant et points d’équipe (points, rang, duel ouvert). N’inclut ni la liste des membres, ni leurs profils, distances ou activités.
- Accessible depuis la découverte et les duels, y compris pour l’identité historique d’une équipe fermée. Une équipe inconnue ou cachée par la règle de blocage répond au même `404` `{ "error": "Équipe introuvable." }`.
- `avatarUrl` vaut `null` sans photo. Sinon, l’application la charge avec une requête authentifiée sur la route photo ci-dessous.

### `GET /api/teams/:teamId/avatar`

- Tout joueur authentifié qui peut voir l’équipe. Retourne uniquement les octets de l’image, avec son `Content-Type`, `X-Content-Type-Options: nosniff` et une CSP restrictive. Une photo absente, équipe inconnue ou masquée par un blocage répond `404` `{ "error": "Photo d’équipe introuvable." }`.
- L’URL est versionnée (`?v=<millisecondes>`). Toutes les réponses portent `Cache-Control: no-store`. Pas d’accès anonyme.

### `PUT /api/teams/me/name`

- Capitaine actuel. Corps strict : `{ "name": "Les Foulées" }`, avec les mêmes règles de longueur et caractères que la création. `200` `{ "team": MyTeam }` avec les informations et échéances actualisées.
- Le premier changement est immédiat ; après chaque vrai changement, le nom est modifiable à nouveau 7 jours plus tard (délai glissant, UTC). Renvoyer le nom actuel est un succès sans consommer le délai.

### `PUT /api/teams/me/avatar` et `DELETE /api/teams/me/avatar`

- Capitaine actuel. Remplacement : corps strict `{ "image": "data:image/jpeg;base64,..." }`. Formats acceptés : JPEG, PNG, WebP ; le serveur vérifie les octets réels et limite la photo décodée à 256 Ko. `PUT` et `DELETE` répondent `200` `{ "team": MyTeam }` avec l’URL et l’échéance actualisées.
- Le premier changement est immédiat ; les remplacements et le retrait (retour à l’avatar à initiales) partagent un délai photo indépendant de 7 jours, glissant et UTC.
- Erreurs communes des mutations : `400` nom/image invalide, `403` `NOT_CAPTAIN`, `404` `NO_TEAM`. Avant l’échéance, `409` `{ "code": "TEAM_PROFILE_COOLDOWN", "field": "name", "availableAt": "2026-12-09T12:00:00.000Z", "error": "…" }` (ou `"field": "avatar"`).
- Débits : nom 30/minute ; photo 20/minute par joueur. Le téléversement accepte un corps HTTP de 512 Ko au plus.

### `POST /api/teams`

- Joueur sans équipe ; il en devient le capitaine. Corps : `{ "name": "Les Foulées", "sport": "run" }`. `name` : espaces de début et de fin retirés, puis 3 à 40 caractères (comptés en points de code : une émoticône compte pour un), sans caractère de contrôle, non unique. `sport` : sport de la semaine en cours, dès la création.
- `201` `{ "team": MyTeam }`, avec `myRole: "captain"`, `sport.next: null` et le seul créateur dans `members`.
- Erreurs : `400` « Nom d’équipe (3 à 40 caractères) ou sport invalide. » ; `401` `{ "error": "Authentification requise" }` si le compte du jeton n’existe plus ; `409` `ALREADY_IN_TEAM`.
- Débit : 5 par heure. Les invitations reçues restent en attente : les accepter répondra `409` `ALREADY_IN_TEAM`.

### `GET /api/teams/me/leaderboard`

- Membre. `200` `TeamLeaderboard`.
- Semaine UTC du lundi 00:00 inclus au lundi suivant 00:00 exclu (`teamWeek`), sur le sport de la semaine en cours. L’application affiche la période dans le fuseau de l’appareil et explique la métrique (« Distance des sorties de course de cette semaine »).
- `distanceMeters` additionne les sorties de ce sport commencées (`startedAt`) dans la semaine, et `activityCount` les compte. Un membre arrivé en cours de semaine compte pour toute la semaine, sorties d’avant son arrivée comprises.
- `entries` : le lecteur et les membres visibles dont il peut voir la distance (`canSeeTeamDistance` : comptes publics, et comptes privés dont il est ami réciproque), même à 0 m. Rang de compétition : distance décroissante, même rang à distance égale (1, 1, 3), ex aequo affichés par pseudo (casse ignorée).
- `unranked` : les comptes privés visibles dont le lecteur n’est pas ami réciproque, par pseudo (casse ignorée) puis identifiant, sans rang, ni distance, ni nombre de sorties. Un rang placé entre deux distances connues encadrerait la distance privée.
- Comptes sanctionnés et joueurs bloqués dans un sens ou l’autre écartés. Pas de total d’équipe : il ferait déduire une distance privée.
- Erreurs : `404` `NO_TEAM`.
- Exemple, vu par Hugo, qui n’est pas ami réciproque de Zoe :

  ```json
  {
    "week": { "start": "2026-11-30T00:00:00.000Z", "end": "2026-12-07T00:00:00.000Z" },
    "sport": "run",
    "entries": [
      {
        "rank": 1,
        "isMe": true,
        "player": { "id": "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d", "username": "Hugo", "level": 5, "experience": 4120, "createdAt": "2026-10-02T17:40:00.000Z", "avatarUrl": null, "practicedSport": null, "accountVisibility": "public" },
        "role": "member",
        "distanceMeters": 12000,
        "activityCount": 3
      },
      {
        "rank": 1,
        "isMe": false,
        "player": { "id": "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71", "username": "Lea", "level": 8, "experience": 7250, "createdAt": "2026-09-14T08:12:45.000Z", "avatarUrl": "/api/players/1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71/avatar?v=1764320400000", "practicedSport": "run", "accountVisibility": "public" },
        "role": "captain",
        "distanceMeters": 12000,
        "activityCount": 2
      }
    ],
    "unranked": [
      {
        "player": { "id": "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a", "username": "Zoe", "level": 6, "experience": 5600, "createdAt": "2026-10-20T06:55:13.000Z", "avatarUrl": null, "practicedSport": "trail", "accountVisibility": "private" },
        "role": "member"
      }
    ]
  }
  ```

### `PUT /api/teams/me/sport`

- Capitaine. Corps : `{ "sport": "trail" }`. Programme le sport à partir du lundi suivant, 00:00 UTC. Plusieurs changements dans la semaine gardent le dernier ; choisir le sport en cours supprime le changement programmé (`next: null`).
- `200` `{ "sport": { "current": "run", "next": { "sport": "trail", "startsAt": "2026-12-07T00:00:00.000Z" } } }`.
- Erreurs : `400` « Sport invalide. » ; `404` `NO_TEAM` ; `403` `NOT_CAPTAIN`.
- Débit : 30 par minute.

### `GET /api/teams/me/invitations`

- Capitaine. `200` `{ "invitations": SentTeamInvitation[] }` : invitations en attente de son équipe, la plus récente en premier (`createdAt`, puis identifiant), 20 au plus. Un invité sanctionné ou bloqué n’est pas listé, mais son invitation occupe une place du plafond.
- Erreurs : `404` `NO_TEAM` ; `403` `NOT_CAPTAIN`.

### `POST /api/teams/me/invitations`

- Capitaine. Corps : `{ "playerId": "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d" }`.
- `201` :

  ```json
  {
    "invitation": {
      "id": "8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e",
      "createdAt": "2026-12-05T09:12:03.250Z",
      "player": { "id": "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d", "username": "Max", "level": 2, "experience": 1500, "createdAt": "2026-11-20T12:00:00.000Z", "avatarUrl": null, "practicedSport": null, "accountVisibility": "public" }
    }
  }
  ```

- Erreurs : `400` « Identifiant du joueur invalide. » (aussi pour son propre identifiant) ; `404` `NO_TEAM` ; `403` `NOT_CAPTAIN` ; `404` « Joueur introuvable. » (inconnu, banni ou suspendu, ou blocage dans un sens ou l’autre avec le capitaine) ; `403` `PRIVATE_ACCOUNT` (compte privé dont le capitaine n’est pas ami réciproque) ; `409` `ALREADY_MEMBER` ; `409` `TEAM_FULL` ; `409` `ALREADY_INVITED` ; `409` `TOO_MANY_INVITATIONS`.
- Inviter un joueur d’une autre équipe est permis et ne révèle pas son appartenance : son acceptation répondra `409` `ALREADY_IN_TEAM` tant qu’il ne l’aura pas quittée.
- Débit : 30 par heure. Envoie la notification `team_invitation` à l’invité.

### `DELETE /api/teams/me/invitations/:invitationId`

- Capitaine : annule une invitation en attente de son équipe. `204` sans corps.
- Erreurs : `400` « Identifiant d’invitation invalide. » ; `404` `NO_TEAM` ; `403` `NOT_CAPTAIN` ; `404` « Invitation introuvable. » (inconnue, d’une autre équipe ou plus en attente).
- Débit : 30 par minute.

### `GET /api/teams/invitations`

- Tout joueur, avec ou sans équipe. `200` `{ "invitations": ReceivedTeamInvitation[] }` : invitations en attente reçues, la plus récente en premier (`createdAt`, puis identifiant), 50 au plus. Écartées avant la limite : équipe fermée, auteur banni, suspendu ou bloqué dans un sens ou l’autre. Cette boîte fait foi, que la notification soit arrivée ou non.
- Exemple :

  ```json
  {
    "invitations": [
      {
        "id": "3e5f7a9b-1c2d-4e3f-9a5b-6c7d8e9f0a1b",
        "createdAt": "2026-12-04T20:15:32.418Z",
        "team": { "id": "b2d4e6f8-1a3c-4e5f-8a7b-9c0d1e2f3a4b", "name": "Club des Rapides", "memberCount": 7, "sport": "bike" },
        "inviter": { "id": "e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8", "username": "Sam", "level": 9, "experience": 8300, "createdAt": "2026-08-30T19:21:07.000Z", "avatarUrl": null, "practicedSport": "bike", "accountVisibility": "public" }
      }
    ]
  }
  ```

### `POST /api/teams/invitations/:invitationId/accept`

- Joueur invité, sans équipe. Sans corps. `200` `{ "team": MyTeam }`, avec `myRole: "member"`. Ses autres invitations en attente sont annulées dans la même transaction.
- Erreurs : `400` « Identifiant d’invitation invalide. » ; `404` « Invitation introuvable. » (inconnue ou adressée à un autre joueur) ; `409` `ALREADY_IN_TEAM`, y compris quand une acceptation simultanée l’a emporté et a donc annulé cette invitation ; `404` « Invitation introuvable. » (plus en attente, équipe fermée, auteur banni, suspendu ou bloqué) ; `409` `TEAM_FULL`.
- Débit : 30 par minute.

### `POST /api/teams/invitations/:invitationId/decline`

- Joueur invité. Sans corps. `204`.
- Erreurs : `400` « Identifiant d’invitation invalide. » ; `404` « Invitation introuvable. » (les cas des deux `404` de l’acceptation, que le joueur ait une équipe ou non).
- Débit : 30 par minute.

### `PUT /api/teams/me/captain`

- Capitaine : transmet son rôle à un membre et devient membre. Corps : `{ "playerId": "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d" }`. `204`.
- Erreurs : `400` « Identifiant du joueur invalide. » (aussi pour son propre identifiant) ; `404` `NO_TEAM` ; `403` `NOT_CAPTAIN` ; `404` « Joueur introuvable. » (pas un membre actuel visible du capitaine : autre équipe, compte sanctionné, blocage).
- Débit : 30 par minute.

### `DELETE /api/teams/me/members/:playerId`

- Capitaine : retire un membre. `204`. Dans la même transaction, le membre perd sa sélection, donc sa confirmation, dans les duels `proposed` ou `preparing` de l’équipe ; un duel `active` garde sa liste figée.
- Erreurs : `400` « Identifiant du joueur invalide. » (aussi pour son propre identifiant : le capitaine quitte l’équipe par `DELETE /api/teams/me/membership`) ; `404` `NO_TEAM` ; `403` `NOT_CAPTAIN` ; `404` « Joueur introuvable. » (mêmes cas que le transfert du rôle).
- Débit : 30 par minute.

### `DELETE /api/teams/me/membership`

- Membre : quitte son équipe. `204`. Dans la même transaction :
  - sa sélection dans les duels `proposed` ou `preparing` de l’équipe est supprimée ; dans un duel `active`, il reste participant, continue de compter et garde l’accès au duel ;
  - s’il était capitaine, le rôle passe au membre non sanctionné le plus ancien, sinon au plus ancien ;
  - s’il était le dernier membre, l’équipe est fermée : invitations en attente annulées, duels `proposed` ou `preparing` annulés. Une équipe fermée n’est jamais rouverte et garde son nom dans ses duels.
- Erreurs : `404` `NO_TEAM`.
- Débit : 30 par minute.

### `GET /api/teams`

- Membre d’une équipe, pour parcourir les adversaires. `search` est facultatif : 2 à 40 caractères après retrait des espaces de début et de fin. `sort=name` (par défaut) trie du A au Z ; `sort=members` trie par nombre de membres visibles décroissant, puis par nom. L’identifiant départage les égalités. `page` va de 1 à 100 000 (1 par défaut).
- `200` `{ "teams": TeamSummary[], "hasMore": boolean }` : jusqu’à 10 équipes ouvertes par page. Le filtre sur le nom ignore la casse ; `%`, `_` et `\` sont cherchés tels quels. L’équipe du lecteur et les équipes dont un membre a un blocage, dans un sens ou dans l’autre, avec un membre de la sienne sont exclues avant la pagination. `hasMore` indique qu’il reste des résultats.
- Erreurs : `400` « La recherche doit contenir de 2 à 40 caractères. » ou « Tri ou page invalide. » ; `404` `NO_TEAM`.
- Débit : 30 par minute.

## Duels

- **Proposition** (`proposed`) : le capitaine de l’équipe qui défie (`challenger`) choisit l’équipe défiée (`challenged`), le sport et le nombre de participants par côté. Le capitaine défié a 48 h pour répondre (`pendingUntil`). Un seul duel ouvert (`proposed`, `preparing` ou `active`) par paire d’équipes, dans un sens comme dans l’autre ; une équipe peut avoir des duels ouverts contre plusieurs équipes.
- **Préparation** (`preparing`) : après l’acceptation (`answeredAt`), chaque capitaine sélectionne au plus `participantCount` membres de son côté, et chaque joueur sélectionné confirme lui-même sa participation. Un duel qui n’a pas démarré 72 h après l’acceptation (`pendingUntil`) est annulé.
- **Départ** (`active`) : automatique, dans la transaction de la confirmation qui donne à chaque côté exactement `participantCount` confirmations. `startsAt` est cet instant, `competitionEndsAt` = `startsAt` + 7 jours, `syncEndsAt` = `competitionEndsAt` + 24 h, en millisecondes exactes (un changement d’heure ne les décale pas). Les listes sont alors figées : un participant qui quitte son équipe continue de compter, et personne ne s’ajoute.
- **Synchronisation** (`syncing`, statut présenté seulement) : un duel `active` dont `competitionEndsAt` est passé (« Synchronisation en cours », jusqu’à `syncEndsAt`). Il reste `syncing` jusqu’à sa clôture.
- **Clôture** (`closed`) : une minute au moins après `syncEndsAt`, dès la lecture du duel, sinon au passage suivant du règlement périodique (au démarrage de l’API, puis toutes les 60 s ; sans base de données, avec `ALLOW_IN_MEMORY_STORAGE=true`, seule la lecture du détail règle un duel). Contributions, totaux et issue sont figés en une transaction ; `finishedAt` est l’heure de la clôture.
- **Refus** (`declined`) : par le capitaine défié ; `finishedAt` = `answeredAt`.
- **Annulation** (`cancelled`) : par l’un des deux capitaines avant le départ (`finishedAt` = heure de l’annulation), à la fermeture de l’une des deux équipes (`finishedAt` = heure de la fermeture, ou l’échéance si elle est déjà dépassée), ou hors délai. Une proposition ou une préparation hors délai est présentée `cancelled` dès son échéance, avec `finishedAt` = l’échéance dépassée, même avant son règlement.
- **Score** : comptent les sorties des participants confirmés, du sport du duel, commencées (`startedAt`) dans `[startsAt, competitionEndsAt[` et enregistrées par l’API avant `syncEndsAt` : une sortie faite hors ligne compte si elle est synchronisée à temps. Ne comptent pas les sorties d’un autre sport, hors période, d’un joueur hors liste, ni celles reçues après `syncEndsAt`, qui restent dans l’historique. Un joueur peut participer à plusieurs duels à la fois : une même sortie compte dans chacun. Pendant `active` et `syncing`, les totaux sont recalculés à chaque lecture ; ils sont figés à la clôture.
- **Issue** : le plus grand total gagne ; égalité au mètre près, 0 contre 0 compris.
- **Accès** : un duel n’existe que pour les membres actuels de ses deux équipes et pour ses participants, même après leur départ de l’équipe. Pour tout autre joueur, comme pour un identifiant inconnu, chaque route répond `404` `{ "error": "Duel introuvable." }`. `403` `NOT_CAPTAIN` ne répond qu’à un joueur qui a accès au duel. Les blocages entre les deux équipes sont vérifiés à la proposition et à l’acceptation.
- Les écritures renvoient `{ "duel": Duel }` au format du détail, `lineup` compris.

### `GET /api/duels`

- Tout joueur. `200` `{ "duels": Duel[] }`, sans `lineup` : les duels de son équipe actuelle et ceux dont il est participant. D’abord les ouverts (`proposed`, `preparing`, `active`, `syncing`), 50 au plus, puis les terminés (`closed`, `declined`, `cancelled`), 20 au plus ; dans chaque groupe, du plus récent au plus ancien (`createdAt`, puis identifiant). Un duel hors délai pas encore réglé figure parmi les terminés. La liste ne règle aucun duel : un duel à clore y reste `syncing` jusqu’au passage suivant du règlement ou jusqu’à la lecture de son détail. Sans équipe ni participation : `{ "duels": [] }`. Pas de pagination en V1.

### `POST /api/duels`

- Capitaine. Corps : `{ "opponentTeamId": "b2d4e6f8-1a3c-4e5f-8a7b-9c0d1e2f3a4b", "sport": "run", "participantCount": 2 }`.
- `201` `{ "duel": Duel }` : statut `proposed`, `pendingUntil` = création + 48 h, `lineup: []`.
- Erreurs : `400` « Équipe, sport ou nombre de participants invalide. » ; `404` `NO_TEAM` ; `403` `NOT_CAPTAIN` ; `404` « Équipe introuvable. » (inconnue, fermée, la sienne, sans capitaine, ou blocage dans un sens ou l’autre entre un membre de chaque équipe) ; `409` `NOT_ENOUGH_MEMBERS` (moins de `participantCount` membres visibles du capitaine, lui compris) ; `409` `TEAM_DUEL_ALREADY_OPEN` (l’équipe du capitaine est déjà engagée, ou la paire a déjà un duel ouvert) ; `409` `OPPONENT_DUEL_ALREADY_OPEN` (l’équipe défiée est déjà engagée). Une équipe est engagée par un duel `preparing` ou `active`, ou par la proposition qu’elle a envoyée ; les propositions qu’elle a reçues ne l’engagent pas : plusieurs équipes peuvent la défier tant qu’elle n’en accepte aucune. Un duel hors délai de l’une ou l’autre équipe est d’abord annulé à son échéance.
- Débit : 10 par heure. Envoie la notification `duel_received` au capitaine de l’équipe défiée.

### `GET /api/duels/:id`

- Membre actuel d’une des deux équipes, ou participant. `200` `{ "duel": Duel }`, `lineup` compris. Un duel échu (hors délai, ou à clore) est d’abord réglé, puis relu : la réponse montre l’état réglé.
- Erreurs : `400` « Identifiant du duel invalide. » ; `404` « Duel introuvable. ».
- Exemple, vu par Lea pendant la compétition :

  ```json
  {
    "duel": {
      "id": "7c6b5a49-3e2d-4c1b-8a9f-0e1d2c3b4a59",
      "status": "active",
      "sport": "run",
      "participantCount": 2,
      "createdAt": "2026-12-01T17:20:41.000Z",
      "pendingUntil": null,
      "answeredAt": "2026-12-01T18:02:03.120Z",
      "startsAt": "2026-12-03T19:45:10.250Z",
      "competitionEndsAt": "2026-12-10T19:45:10.250Z",
      "syncEndsAt": "2026-12-11T19:45:10.250Z",
      "finishedAt": null,
      "myTeam": { "id": "6f1c2a90-3b1e-4d7a-9c5e-2f8b7a1d4e60", "name": "Les Foulées", "side": "challenger", "selectedCount": 2, "confirmedCount": 2, "distanceMeters": 23750 },
      "opponent": { "id": "b2d4e6f8-1a3c-4e5f-8a7b-9c0d1e2f3a4b", "name": "Club des Rapides", "avatarUrl": null, "confirmedCount": 2, "distanceMeters": 19100 },
      "me": { "role": "captain", "selected": true, "confirmed": true, "contributionMeters": 12000 },
      "result": null,
      "lineup": [
        {
          "player": { "id": "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d", "username": "Hugo", "level": 5, "experience": 4120, "createdAt": "2026-10-02T17:40:00.000Z", "avatarUrl": null, "practicedSport": null, "accountVisibility": "public" },
          "confirmed": true
        },
        {
          "player": { "id": "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71", "username": "Lea", "level": 8, "experience": 7250, "createdAt": "2026-09-14T08:12:45.000Z", "avatarUrl": "/api/players/1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71/avatar?v=1764320400000", "practicedSport": "run", "accountVisibility": "public" },
          "confirmed": true
        }
      ],
      "opponentLineup": [
        { "player": null, "alias": "user-3f9a1c07be", "confirmed": true },
        {
          "player": { "id": "8d2e4f6a-1b3c-4d5e-9f0a-2b4c6d8e0f13", "username": "Max", "level": 6, "experience": 5030, "createdAt": "2026-09-20T10:05:00.000Z", "avatarUrl": null, "practicedSport": "run", "accountVisibility": "public" },
          "confirmed": true
        }
      ]
    }
  }
  ```

- Une fois clos, le même duel donne aux deux équipes `"status": "closed"`, `"finishedAt": "2026-12-11T19:46:30.004Z"` et `"result": { "winnerTeamId": "6f1c2a90-3b1e-4d7a-9c5e-2f8b7a1d4e60", "draw": false }` si les totaux figés restent dans cet ordre.

### `PUT /api/duels/:id/answer`

- Capitaine actuel de l’équipe défiée. Corps : `{ "accept": true }`.
- `200` `{ "duel": Duel }` : `preparing` à l’acceptation (`answeredAt`, `pendingUntil` = acceptation + 72 h), `declined` au refus. L’acceptation annule (`cancelled`) les autres propositions **envoyées** par l’une des deux équipes ; les demandes **reçues** restent `proposed` (elles pourront être acceptées une fois ce duel terminé ou annulé, ou expireront).
- Erreurs : `400` « Identifiant du duel invalide. », puis « Réponse invalide. » ; `404` « Duel introuvable. » ; `403` `NOT_CAPTAIN` (le capitaine de l’équipe qui défie compris) ; `409` `DUEL_NOT_PROPOSED` (déjà répondu, annulé ou hors délai) ; à l’acceptation seulement, `404` « Équipe introuvable. » (blocage apparu entre les deux équipes) puis `409` `NOT_ENOUGH_MEMBERS` (moins de `participantCount` membres visibles du capitaine défié, lui compris), puis `409` `TEAM_DUEL_ALREADY_OPEN` (l’équipe défiée a déjà un duel en préparation ou en cours : une seule demande acceptée à la fois).
- Débit : 30 par minute.

### `PUT /api/duels/:id/selection`

- Capitaine actuel de l’une des deux équipes, pendant `preparing`. Corps : `{ "playerIds": ["1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71", "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d"] }`, la sélection complète de son côté : 0 à `participantCount` identifiants distincts, le sien compris s’il participe.
- `200` `{ "duel": Duel }`. La sélection de son côté est remplacée : un joueur retiré perd sa confirmation, un joueur gardé garde la sienne, un nouveau doit confirmer. Une sélection ne démarre jamais le duel.
- Erreurs : `400` « Identifiant du duel invalide. », puis « Sélection invalide. » (plus de 20 identifiants, identifiant invalide ou en double) ; `404` « Duel introuvable. » ; `403` `NOT_CAPTAIN` ; `409` `DUEL_NOT_PREPARING` ; `409` `SELECTION_TOO_LARGE` ; `404` « Joueur introuvable. » (un identifiant n’est pas un membre visible du capitaine : autre équipe, compte sanctionné, blocage).
- Débit : 30 par minute. Envoie la notification `duel_selected` à chaque joueur ajouté, sauf au capitaine lui-même.

### `PUT /api/duels/:id/confirmation`

- Joueur sélectionné, pour lui-même, pendant `preparing`. Sans corps. Avant l’appel, l’application annonce quand le duel démarre et qu’il dure 7 jours ; le calendrier complet (synchronisation comprise) reste affiché dans le détail du duel.
- `200` `{ "duel": Duel }`. Une confirmation répétée ne change rien. Si chaque côté compte alors `participantCount` confirmations, le duel démarre dans la même transaction : la réponse est `active`, avec ses bornes.
- Erreurs : `400` « Identifiant du duel invalide. » ; `404` « Duel introuvable. » ; `409` `DUEL_NOT_PREPARING` ; `409` `NOT_SELECTED`.
- Débit : 30 par minute.

### `DELETE /api/duels/:id/confirmation`

- Joueur sélectionné, avant le départ. Sans corps. Retire sa confirmation ; sans effet si elle était déjà absente. `200` `{ "duel": Duel }`.
- Erreurs : `400` « Identifiant du duel invalide. » ; `404` « Duel introuvable. » ; `409` `DUEL_NOT_PREPARING` ; `409` `NOT_SELECTED`.
- Débit : 30 par minute.

### `DELETE /api/duels/:id`

- Capitaine actuel de l’une des deux équipes, avant le départ (`proposed` ou `preparing`). Sans corps. `200` `{ "duel": Duel }`, statut `cancelled`.
- Erreurs : `400` « Identifiant du duel invalide. » ; `404` « Duel introuvable. » ; `403` `NOT_CAPTAIN` ; `409` `DUEL_NOT_CANCELLABLE`.
- Débit : 30 par minute.

## Notifications des équipes et des duels

| `type` | Destinataire | `data` | Envoi |
| --- | --- | --- | --- |
| `team_invitation` | joueur invité | `{ invitationId, teamName }`, nom de l’équipe qui invite | après l’enregistrement de l’invitation |
| `duel_received` | capitaine de l’équipe défiée | `{ duelId, teamName }`, nom de l’équipe qui défie | après l’enregistrement de la proposition |
| `duel_selected` | chaque joueur ajouté à une sélection, sauf le capitaine qui sélectionne | `{ duelId, teamName }`, nom de l’équipe adverse | après l’enregistrement de la sélection |
| `duel_closed` | chaque participant de la liste figée | `{ duelId }` | dans la transaction de clôture |

- `GET /api/notifications` les renvoie comme les autres événements de jeu, par exemple `{ "id": "c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5", "type": "team_invitation", "createdAt": "2026-12-04T20:15:32.512Z", "read": false, "data": { "invitationId": "3e5f7a9b-1c2d-4e3f-9a5b-6c7d8e9f0a1b", "teamName": "Club des Rapides" } }`.
- Sans auteur (`actor_id` NULL), elles ne sont jamais masquées. Elles sont dédoublonnées par `(joueur, type, dedupe_key)`, la clé étant l’identifiant de l’invitation ou du duel : un joueur retiré puis sélectionné de nouveau n’est notifié qu’une fois par duel.
- Le `payload` ne contient que des identifiants et un nom d’équipe, figé à l’envoi : jamais de distance ni de nom de joueur.
- Les trois premières partent après la transaction, au mieux : un échec est journalisé sans faire échouer l’action. `duel_closed` est insérée dans la transaction de clôture (`ON CONFLICT DO NOTHING`). La boîte des invitations (`GET /api/teams/invitations`) et la liste des duels (`GET /api/duels`) font foi.
- L’application ouvre `/amis?onglet=equipes` au clic. Une version antérieure à #150 compte ces types dans `unreadCount` sans pouvoir les afficher.

## Schémas Zod

Bornes tirées de `entities/team.ts` et `entities/duel.ts`.

```ts
const identifier = z.string().uuid().transform((value) => value.toLowerCase());
const sport = z.enum(ACTIVITY_TYPES);

const createTeamBody = z.strictObject({ name: z.string().trim().refine(isValidTeamName), sport });
const teamNameBody = z.strictObject({ name: z.string().trim().refine(isValidTeamName) });
const teamAvatarBody = z.strictObject({ image: z.string().max(400_000) });
const teamParams = z.object({ teamId: identifier });
const teamSportBody = z.strictObject({ sport });
// Invitation et transfert du rôle ; son propre identifiant donne ensuite le même 400.
const playerBody = z.strictObject({ playerId: identifier });
const invitationParams = z.object({ invitationId: identifier });
const memberParams = z.object({ playerId: identifier });
const teamSearchQuery = z.object({
  search: z.string().trim().min(2).max(40).optional(),
  sort: z.enum(['name', 'members']).default('name'),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

const duelParams = z.object({ id: identifier });
const proposeDuelBody = z.strictObject({
  opponentTeamId: identifier,
  sport,
  participantCount: z.number().int().min(1).max(20),
});
const answerDuelBody = z.strictObject({ accept: z.boolean() });
const duelSelectionBody = z.strictObject({
  playerIds: z.array(identifier).max(20).refine((ids) => new Set(ids).size === ids.length),
});
```
