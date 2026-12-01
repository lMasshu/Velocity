# Directives Agents & Architecture - Stride Quest (strave-like-rpg)

Ce document sert de guide de référence pour tout agent autonome ou développeur intervenant sur le projet **Stride Quest**. Il synthétise la vision produit, l'état de l'existant technique, les règles d'architecture par pôle, ainsi que les standards d'ingénierie logicielle.

---

## 1. Vision Produit & Concept

**Stride Quest** est une application hybride fusionnant le **suivi d'activités sportives géolocalisées** (style Strava) et les **mécaniques de jeu vidéo de rôle et d'exploration** (RPG). L'objectif est d'encourager l'activité physique par la gamification et la coopération communautaire.

Le projet s'articule autour de trois piliers fondamentaux :

### A. Le Cœur "Tracking Sportif"
- **Système de comptes & profils** : Inscription et connexion sécurisées (norme CNIL/ANSSI), niveau du joueur (XP), inventaire de badges, statistiques périodiques (semaine, mois, année), graphique de distance par sport et historique d'activités.
- **Enregistrement en temps réel** : Capture et télémétrie GPS (lat/lng, vitesse, allure, altitude, distance cumulée, chronomètre actif/pause).
- **Dimension sociale** : Sauvegarde et publication des tracés. Ces parcours publics alimentent un catalogue d'« idées de tracés » à proximité pour la communauté (recommandations, kudos, abonnements).

### B. Mécanique d'Exploration (Quêtes Dynamiques)
- **Génération dynamique de Points d'Intérêt (POI)** : Calcul automatique de destinations basé sur la topographie locale (parcs, bois, monuments, intersections sécurisées, chemins ruraux).
- **Génération de parcours intelligents** : Boucles asymétriques anti-aller-retour adaptées à une distance cible demandée par l'utilisateur.
- **Affichage des quêtes quotidiennes** : Défis présente d'abord les quêtes, avec des paliers de distance aux niveaux 5 et 10. Chaque carte lance la quête en une action. Pendant une tentative, Défis affiche la reprise et l'abandon plutôt que de proposer une autre quête. La pastille rouge disparaît lorsque l'API confirme une réussite quotidienne. L'aperçu du raid est secondaire, replié par défaut et identifié comme démonstration.
- **Distances des quêtes** : Défis affiche le circuit réellement calculé pour Boucle, la distance aller pour Découverte et l'objectif exact pour Défi de distance. Le lancement réutilise le tracé affiché. Pour Boucle, retenir le premier circuit dans la marge (13 %, minimum 200 m) ou le meilleur des trois essais ; pour Découverte, écarter les lieux dont le trajet dépasse cette marge ou n'atteint pas le lieu.
- **Synchronisation hors ligne** : IndexedDB conserve par compte les courses enregistrées et les preuves de quête en attente. La synchronisation reprend sur ouverture, retour réseau et réessai périodique. `POST /api/activities` accepte `clientActivityId` et dédoublonne par UUID ; le profil fusionne les versions locale et serveur. La confirmation d'une quête peut être envoyée après l'échéance avec son jour d'origine ; appliquer la migration `005_daily_quest_attempt_history.sql` sur une base existante pour conserver l'identifiant des tentatives remplacées.
- **Suivi des quêtes** : une position GPS précise est requise avant de lancer le chrono ; une boucle dont le départ est à plus de 100 m propose un recalcul. Fermer le suivi ramène à Défis, où la tentative peut être reprise sur le même appareil avec ses relevés et son échéance. Seul l'abandon explicite arrête la tentative.
- **Reprise après interruption** : au démarrage, le client rejoue les relevés déjà sauvegardés dans IndexedDB et remet en file les preuves dont l’objectif a été atteint avant l’échéance, avec le jour d’origine. La mise en file et le retrait des relevés de reprise partagent une transaction IndexedDB. Défis rafraîchit son quota à l’échéance et au retour au premier plan.
- **Contrainte temporelle** : Compte à rebours calculé dynamiquement selon la distance et une vitesse cible de complétion.
- **Validation sur le terrain** : Détection physique du joueur dans le rayon cible du POI avec confirmation par feedback haptique et mise à jour de l'état de quête.
- **Quêtes quotidiennes** : choisir et préparer dans Défis (`/defis`) une Boucle avec étapes et retour au départ, une Découverte d'un POI réel ou un Défi de distance sans itinéraire imposé. Le suivi GPS s'ouvre sur la carte après le démarrage. Les routes authentifiées `/api/quests/today` contrôlent une tentative active et une réussite par compte et par jour UTC. Un abandon ou une expiration ne consomme pas le quota. L'API vérifie les relevés GPS transmis avant de confirmer la réussite ; la table `daily_quests` stocke l'objectif, l'échéance et le statut sans garder les relevés. Appliquer la migration `004_daily_quests.sql` sur une base existante. La recette sur téléphone et PostGIS reste à faire ; voir le [plan alpha](docs/superpowers/plans/2026-11-26-alpha-quete-gps.md).

### C. Mécanique Communautaire (Boss de Raid)
- **Worker de raid RabbitMQ** : `RAID_WORKER_ENABLED=true` active le chemin asynchrone après application de `011_raid_queue.sql`. L’API conserve les lots dans PostgreSQL avant de répondre `202` ; `npm --prefix apps/api run worker:raid` publie les identifiants sur RabbitMQ et confirme les dégâts. Voir la [recette Samsung](docs/recette-raid-rabbitmq-android.md).
- **Raid alpha en direct** : l’app met les relevés GPS natifs en file IndexedDB par compte et envoie des lots toutes les cinq secondes à `/api/raids/batches`. PostgreSQL confirme les contributions indépendamment de la sauvegarde d’activité ; le flux SSE `/api/raids/events` signale les changements et un rafraîchissement reste disponible. Appliquer les migrations `008_live_raids.sql` à `010_raid_sport_weights.sql` sur une base existante. Le seed de recette propose Géant Skelette (Cuignières, 10 km) et Tasty Crousty (métropole, Corse comprise).
- **Boss géo-localisés multi-échelles** : Entités apparaissant à l'échelle locale (ville), régionale/nationale ou mondiale.
- **Coopération asynchrone massive** : Tout effort physique valide enregistré dans la zone géographique d'influence du boss est converti en « dégâts » réduisant ses points de vie globaux (HP).
- **Profils & stats des monstres** : HP colossaux, résistances à certains types d'efforts (ex. sensibilité au dénivelé, à la course rythmée ou à la marche longue).
- **Événements & récompenses** : Si le boss est vaincu avant la date limite, tous les contributeurs reçoivent de l'expérience et des badges exclusifs affichés sur leur profil.

---

## 2. Organisation du Dépôt & État de l'Existant

Le dépôt est structuré en monorepo :

```text
strave-like-rpg/
├── mobile-ionic/           # Application mobile front-end (Ionic React 9 + Vite 8)
│   ├── src/
│   │   ├── auth/           # Contexte d'authentification (AuthProvider, authForm, sessionStorage)
│   │   ├── components/     # Composants UI (ProfileTabs, ProfileStatsPanel, ErrorBoundary, QuestRunHud...)
│   │   ├── hooks/          # Hooks React (useGeolocationTracker, useQuestRun, useWatchLink...)
│   │   ├── services/       # Services métier (apiClient, geo, questGenerator, watchSync, playerLevel...)
│   │   ├── pages/          # Écrans (AuthPage, Home, Map, Profile, Settings, Notifications)
│   │   └── data/           # Types et données partagées
│   └── vite.config.ts      # Configuration Vite & Vitest
├── apps/
│   └── api/                # Backend REST API Fastify 5 + TypeScript
│       ├── src/
│       │   ├── core/       # Entités métier (Player, Activity), services (authService, activityService)
│       │   ├── infrastructure/ # Dépôts PostgreSQL natifs, vérificateur Auth0, routes HTTP Fastify
│       │   └── index.ts    # Point d'entrée du serveur API (port 3000)
│       └── .env.example    # Configuration d'environnement backend
├── database/               # Schémas relationnels et extensions spatiales
│   ├── init.sql            # Initialisation PostGIS (players, raids, activities, raid_damage_events)
│   ├── seed.sql            # Données de démonstration et comptes de test
│   └── migrations/         # Migrations incrémentales (ex: 001_activities_external_device.sql)
├── infrastructure/         # Définition des environnements conteneurisés
│   └── docker-compose.yml  # Services PostgreSQL 16 (PostGIS 3.4) et Redis 7
├── packages/               # Contrats d'interfaces partagés (types DTO, contrats d'API)
└── .github/workflows/      # Intégration continue (ESLint, Prettier, Vitest, build Vite & API)
```

### Stack Technique en Place :
- **Mobile** : React 19, Ionic React 9, TypeScript 5.8, Vite 8, Mapbox GL 3.32, Capacitor 8 (Geolocation, Haptics, App, Status-bar, Health Connect, `@capgo/background-geolocation`).
- **Backend API** : Node.js 22+, Fastify 5, Zod 3, Jose (JWKS Auth0), @fastify/jwt, @fastify/rate-limit, pg 8.
- **Base de Données** : PostgreSQL 16 avec extensions PostGIS 3.4, `citext` et `pgcrypto`.
- **Cache & Concurrence** : Redis 7 (Alpine).
- **Qualité & Tests** : ESLint 9, Prettier 3, Vitest 3 & 4 (460+ tests unitaires automatisés).

---

## 3. Directives d'Ingénierie par Pôle Technique

### 1. Pôle Développement (Dev) - Frontend & Logique Métier

#### Authentification & Sécurité (Règles Critiques) :
- **Norme des mots de passe (CNIL / ANSSI / OWASP)** :
  - **12 caractères minimum** exigés à l'inscription.
  - Au moins 1 lettre majuscule, 1 lettre minuscule, 1 chiffre et 1 caractère spécial (`[^A-Za-z0-9]`).
  - Validation stricte des deux côtés : schéma Zod `registerSchema` dans `apps/api` et validateur `evaluatePassword()` dans `mobile-ionic`.
  - **Indicateur visuel dynamique** : sous le champ mot de passe, jauge de force dynamique (Très faible / Moyen / Solide / Conforme) et checklist interactive réactive à la frappe.
- **Sessions & Tokens signés** :
  - Signature obligatoire par jeton JWT signé avec `JWT_SECRET` (32 caractères minimum requis).
  - Interdiction totale des faux en-têtes non vérifiés (ex. ancien header `x-player-id`).
- **Connexion Google via Auth0** :
  - Vérification cryptographique de l'ID token côté serveur via le JWKS du tenant Auth0 (`Auth0IdentityVerifier` avec `jose`). Aucune confiance aveugle dans le payload client.
- **Hachage des mots de passe** :
  - Utilisation de `scrypt` avec sel unique aléatoire et paramètres calibrés (`N=32768, r=8, p=1`).

#### Frontend / Mobile (`mobile-ionic/`) :
- **Maître de Guilde (Coach IA & Suivi de progression)** :
  - Modal immersif `<GuildMasterModal>` accessible depuis l'Accueil (`Home.tsx`) et les Paramètres (`Settings.tsx`).
  - Section de configuration `<CoachSettingsSection>` avec bascule d'activation (opt-in) et sélection de l'objectif sportif (`casual`, `active`, `5k`, `10k`, `half-marathon`, `marathon`).
  - Gestion hors-ligne et résilience : si Ollama est indisponible, l'application reste fluide et propose un message explicatif sans bloquer l'expérience sportive.
  - **Support Mode Sombre Bimodal** : isolation stricte des palettes (`lime-frost` ne doit pas forcer de fond clair) et règles sombres dédiées (`[data-theme="dark"]`, `.ion-palette-dark`) pour éliminer tout flash blanc ou carte blanche résiduelle.
- **Isolation des Formulaires (Anti-conflit Autofill)** :
  - Utiliser systématiquement une clé React propre au mode (`key={mode}` sur `<form>`, et `key={isRegister ? "reg-pwd" : "login-pwd"}` sur l'input) pour forcer le démontage/remontage DOM propre.
  - En mode Connexion, `autoComplete="current-password"` et `name="password"` pour que le navigateur propose les identifiants enregistrés sans suggérer de mot de passe généré.
  - Remasquer le mot de passe au changement de formulaire. L’icône représente l’état de visibilité et le libellé accessible décrit l’action.
- **Interactions UX** : les onglets Ionic restent montés ; le suivi GPS et le flux de raids s'arrêtent hors écran, et les polygones de raid sont réutilisés depuis le cache local. Le rythme réel distingue une précision GPS insuffisante d'une perte de signal. Les validations à la frappe réutilisent les règles de soumission. Les chargements conservent leur géométrie via des squelettes décoratifs et un état lisible. L’écran Défis indique la recherche du tracé puis le démarrage de la quête quotidienne. Les toasts sont gérés dans la session authentifiée ; l’annulation de « Tout lire » préserve les lectures postérieures. Les animations respectent `prefers-reduced-motion`. Le tracé de quête porte des chevrons de sens créés à l’exécution (`mapRouteArrows.ts`), donc visibles aussi en carte de repli sans glyphes. Voir le [plan UX et sa matrice de recette](docs/superpowers/plans/2026-11-28-ux-19-criteres.md).
- **Amis et conversations**. Les cartes et l’en-tête de la conversation ouvrent le profil du joueur. Le profil indique l’ancienneté, le niveau, la progression, les abonnés, les abonnements et l’état de suivi. La liste des suggestions distingue le chargement, l’absence de résultat et l’échec réessayable. Le raccourci Messages de l’en-tête et de la page Amis ouvre `/messages`. Le compteur de non-lus se charge à l’ouverture de la session et se rafraîchit toutes les 5 secondes au premier plan. Une notification dans l’application propose d’ouvrir la boîte de réception au premier constat de messages non lus et à chaque hausse du compteur en dehors de la messagerie. La conversation affiche les messages reçus à gauche, avec le pseudo de leur auteur, et les messages envoyés à droite, avec la mention « Toi ». Elle actualise l’historique tant qu’elle est visible et conserve le texte d’un envoi en échec.
  - Les flèches du profil et de la messagerie affichent leur destination. Depuis une discussion, elles ramènent à **Messages → Amis** ou à **Profil → Amis**, selon l’écran d’entrée. Une discussion ouverte par lien direct revient à Messages. Le profil consulté depuis la discussion permet de la reprendre. Le contexte de retour est conservé dans l’URL pour les rechargements.
- **Résilience UI & Bouclier Anti-Vibecode** :
  - Envelopper les écrans majeurs dans `<ErrorBoundary>` pour prévenir les écrans blancs en cas d'erreur de rendu.
  - Respecter la charte graphique sobre (vert athlétique Stride Quest `#65a30d`, pas de dégradés violets génériques, pas de glassmorphism excessif détruisant le contraste WCAG AA).
  - Gérer systématiquement les 4 états de vie : chargement avec skeleton animé, succès hiérarchisé, état vide accueillant, état d'erreur avec bouton de réessai.
- **Enregistrement d'une course (`Map.tsx`, `/enregistrer`)** :
  - Nouvelle sortie : l'onglet « Enregistrer » et « Démarrer une sortie » (accueil) ouvrent `/enregistrer/sport` (`SportSelection.tsx`) : Course, Vélo, Marche ou Randonnée (`RECORDABLE_SPORTS` ; pas de natation, réservée aux montres), dernier sport présélectionné. « Lancer l'activité » ouvre `/enregistrer` sur la vue Statistiques, sortie démarrée ; la demande (`location.state`) est effacée une fois lue pour qu'un retour arrière ne relance rien. Pendant une sortie ou une quête, `useWorkoutInProgress` fait pointer ces deux entrées vers `/enregistrer`.
  - Sport choisi avant de démarrer (`SportPicker.tsx` sur la carte au repos : Course, Marche, Randonnée, Vélo, Natation), mémorisé sur l'appareil (`stride_last_sport`) et envoyé comme `activityType` : il pilote les statistiques et le contrôle anti-triche. Course, Vélo et Natation peuvent contribuer aux raids via ce même enregistrement. Le vélo s'affiche en vitesse (km/h), les autres sports en allure (min/km) — `services/workoutSport.ts`.
  - « Terminer » met la sortie en pause et ouvre « Terminer la sortie ? » : **Annuler** reprend la course (jamais de perte), **Supprimer la sortie** demande une confirmation, **Enregistrer** clôt la sortie à l'heure du clic sur « Terminer » (`finishWorkout(timestampMs)` renvoie l'enregistrement final) puis ouvre l'historique du profil (`navigate("/profil", { state: { profileTab: "activities" } })`).
  - Suivi écran éteint : sur téléphone, pendant une sortie (en cours ou en pause), `useGeolocationTracker` bascule sur `@capgo/background-geolocation` (service Android au premier plan, notification « Stride Quest — sortie en cours ») ; dans le navigateur et avant le départ, le suivi `@capacitor/geolocation` reste utilisé. `android.useLegacyBridge: true` est requis dans `capacitor.config.ts` (sinon Android coupe les positions après 5 min en arrière-plan). La permission `ACCESS_BACKGROUND_LOCATION` n'est pas utilisée. Après installation d'un plugin, lancer `npx cap sync android`.
  - GPS refusé ou indisponible : l'écran affiche une alerte (`role="alert"`) avec **Réessayer** (`retryGps`, qui relance `useGeolocationTracker`) ; **Démarrer** reste désactivé tant que la permission est refusée. Pendant une sortie Android, le service de localisation autorise le repli sur le fournisseur réseau et le badge de précision exige un relevé récent de la sortie.
  - Pendant une sortie native, le service est démarré dès le départ pour le suivi écran éteint. Tant que l’app est visible, seules les positions du suivi classique sont utilisées ; quand elle est masquée, seules celles du service sont utilisées.
  - Historique (`Profile.tsx`) : chaque sortie affiche son tracé réel (`ActivityTrace.tsx`, projection dans `services/traceProjection.ts`) ; aucun tracé pour une séance de montre ou une course en attente de synchronisation.
  - Recette de bout en bout : `cypress/e2e/recette-course.cy.ts` (API et PostgreSQL réels, GPS simulé) couvre pause/reprise, sauvegarde unique, coupure réseau puis réessai sans doublon, GPS refusé, et le parcours accueil → choix du sport → statistiques. Les comptes créés (`recette.*@cypress.local`) sont à supprimer après coup.
- **Montres Connectées (`@capgo/capacitor-health`)** :
  - Liaison en lecture seule Health Connect / Apple Santé.
  - Synchronisation automatique et dédoublonnée des séances de montre (`watchSync.ts`).

#### Backend & Logique Métier (`apps/api`) :
- **Architecture & Ports/Adapters** :
  - Séparation stricte entre le Core métier (`entities`, `services`, interfaces de `ports`) et l'Infrastructure (`repositories/postgres`, `http/app.ts`).
  - Dépôts PostgreSQL natifs avec `pg.Pool`. Au démarrage de l’API, `DATABASE_URL` est obligatoire ; `ALLOW_IN_MEMORY_STORAGE=true` permet un stockage temporaire hors production uniquement. Les tests unitaires peuvent injecter des dépôts en mémoire.
- **Profils publics**. `GET /api/friends/:id` renvoie l’identité publique, la date d’inscription, l’XP, le nombre d’abonnés et d’abonnements et les deux directions de suivi. Le nombre d’activités, la distance et la durée cumulées sur les 30 derniers jours sont calculés côté serveur et réservés aux joueurs qui suivent ce profil.
- **Messagerie privée**. Les lectures et écritures sur `/api/friends/:id/messages` portent sur la paire formée par le joueur authentifié et le destinataire. Le suivi réciproque est vérifié à chaque requête. Retirer un suivi suspend l’accès aux deux joueurs et les messages sont conservés. Le curseur `before` charge les messages précédents. L’identifiant d’envoi fourni par le client évite les doublons lors des réessais.
  - `GET /api/messages/inbox` liste les conversations autorisées par dernier message, avec aperçu et nombre de non lus. `GET /api/messages/unread-count` alimente le badge global. `PUT /api/friends/:id/messages/read-state` ne marque que les messages reçus par le joueur connecté, jusqu’au message affiché. Le compteur est persistant entre sessions.
- **Maître de Guilde (Service LLM Local & Souverain)** :
  - Intégration d'Ollama (`mistral:7b` recommandé par défaut pour sa pertinence en français et sa logique d'instructions, ou `llama3.2:3b` pour contrainte CPU stricte) via `OllamaClient` avec timeout calibré (120s), température resserrée (`0.3`), pénalité de répétition (`repeat_penalty: 1.15`) et repli heuristique autonome.
  - **Sobriété de Réponse & Pertinence Contextuelle** : le prompt n'injecte plus d'exemples rigides de templates qui provoquaient des fuites de méta-consignes et des plans de semi-marathon sur des questions simples (comme "2+2"). Les questions non sportives ou simples sont répondues en une phrase concise, et un programme n'est déployé que sur demande explicite.
  - **Ancrage Temporel Dynamique** : injection de la date du jour réelle (`toLocaleDateString('fr-FR')`) dans le prompt système pour garantir la justesse des calculs d'échéances et de calendrier d'entraînement (ex: délai avant une course cible).
  - **Streaming Temps Réel (Server-Sent Events / SSE)** :
    - Route dédiée `POST /api/coach/messages/stream` : transmission progressive des tokens générés par Ollama (`stream: true`) au client mobile.
    - **Time To First Token (TTFT) < 1,8 s** : l'utilisateur commence à lire immédiatement pendant que le modèle génère le reste de la réponse sous ses yeux, éliminant totalement la sensation d'attente sur écran figé.
    - Le plafond artificiel de tokens (`num_predict`) est desserré (`1000 tokens`) : les programmes complets ne sont plus jamais coupés.
    - Persistance atomique à la fin du flux dans `coach_messages`.
  - **Routage d'Intention & Anti-Contamination (Latence < 2s sur questions simples)** :
    - Classification de l'intention en amont dans `coachService.ts` :
      1. *Générale / Hors-sport / Calcul* (ex: "2+2", "bonjour") : prompt minimaliste sans injection de profil running -> réponse en ~1,9s (10-15 tokens) au lieu de 50s.
      2. *Conseil Running / Récupération* (douleurs, nutrition, équipement) : prompt ciblé conseil sans structure de plan -> réponse bienveillante en 10-15s sans parasitage.
      3. *Programme d'Entraînement Explicite* : cadrage strict (Foncier, Spécifique, Affûtage, max 3 séances/semaine, plafond de sortie longue à 18 km pour semi / 32 km pour marathon).
  - **Périmètre & garde-fous santé (`coachGuard.ts`)** : le coach traite uniquement la course, l'entraînement, la nutrition du sportif et la récupération. `classifyCoachMessage` répond sans appeler le LLM aux demandes hors sujet, aux tentatives d'injection de consignes, aux questions médicales (maladie, traitement, médicament : renvoi vers un médecin) et aux urgences (15 / 112, 3114). `sanitizeCoachReply` retire le Markdown et remplace toute mention de médicament ; une réponse qui ressemble à un refus est remplacée par le repli heuristique.
  - **Plans datés & réalistes (`coachPlanFacts.ts`)** : durées de préparation de référence par distance (5 km 6–8 sem., 10 km 8–10, semi 10–12, marathon 16–18), lecture de la date de course dans le message (« le 12 avril », « dans 10 semaines »). Si le délai est trop court, le serveur répond lui-même avec une alternative réaliste ; sinon, il place en tête de réponse un calendrier daté des phases (base, développement, semaines allégées, affûtage, course) calculé côté serveur.
  - **Persistance en RAM (keep_alive)** : maintien du modèle chargé en mémoire vive (`keep_alive: '60m'`) pour éliminer le délai de rechargement SSD de 9s à chaque requête.
  - **Évaluation Paresseuse (Lazy Evaluation)** : les bilans hebdomadaires sont calculés à la demande lors de la première consultation de la semaine et mis en cache dans `coach_weekly_reports` (zéro appel LLM inutile).
  - **Sobriété de Stockage & Rétention Stricte** : l'historique de discussion est automatiquement purgé au-delà des 30 derniers messages (`purgeOldMessages(playerId, 30)`), garantissant un coût de stockage minime (~15 Ko max par joueur).
- **Anti-Triche & Validation GPS** :
  - Vérification de vélocité maximale (35 km/h à pied, 90 km/h à vélo) et détection des téléportations instantanées.

---

### 2. Pôle Base de Données (BD) - Données Spatiales & Concurrence

#### Modélisation Spatiale & Schéma PostgreSQL :
- **Table `players`** :
  - `email CITEXT NOT NULL UNIQUE` (insensible à la casse natif PostgreSQL).
  - `password_hash TEXT` (hash scrypt, `NULL` si compte Google pur).
  - `auth0_sub VARCHAR(255) UNIQUE`.
- **Table `activities`** :
  - Tracé projeté `GEOMETRY(LineString, 4326)` avec index GiST (`CREATE INDEX ... USING GIST (track);`).
  - Dédoublonnage montre connectée : contrainte unique `activities_external_ref_uniq` sur `(player_id, external_source, external_id)`.
  - L’insertion d’une activité et le crédit d’XP du joueur partagent une transaction PostgreSQL. En cas d’échec, le client peut renvoyer le même `clientActivityId` ; après succès, le renvoi ne recrédite pas d’XP.
  - `POST /api/activities` identifie les refus de validation par le code `ACTIVITY_REJECTED` et répond `500` aux erreurs internes. La file hors ligne conserve la copie d’une course définitivement refusée et affiche le motif dans l’historique, sans la renvoyer automatiquement. Les pannes restent rejouables.
- **Table `raids` & Dégâts Atomiques** :
  - Calcul de distance spatiale native PostGIS (`ST_DWithin`, `ST_Length(geography(track))`).
  - **Interdiction formelle** d'un `SELECT` suivi d'un `UPDATE` non verrouillé pour les PV du boss :
    ```sql
    UPDATE raids
    SET current_health = GREATEST(0, current_health - $1)
    WHERE id = $2 AND status = 'active'
    RETURNING current_health, status;
    ```
- **Tables `coach_weekly_reports` & `coach_messages`** :
  - Unicité du bilan par joueur et semaine : `UNIQUE (player_id, year, week_number)`.
  - Index antéchronologique sur `coach_messages (player_id, created_at DESC)` pour lecture et purge rapide des 30 messages.

#### Gestion des Migrations & Seed :
- Les nouvelles tables et colonnes doivent être ajoutées dans `database/init.sql` pour les nouvelles bases, et sous forme de script incrémental dans `database/migrations/` (ex. `002_coach_guild_master.sql`) pour les bases existantes.
- Sur une base existante, appliquer `012_private_messages.sql` pour la messagerie puis `013_private_message_reads.sql` pour l’état de lecture. L’ordre des messages repose sur une position attribuée par PostgreSQL et indexée par paire. Les envois d’une même paire sont sérialisés pour garder cet ordre sous concurrence. Les tests d’intégration utilisent une base PostGIS dédiée via `TEST_DATABASE_URL`.
- Ne jamais commiter de données de production dans `database/seed.sql`.

---

### 3. Pôle Réseau & Système (Infra) - Télémétrie, Rate Limiting & Scalabilité

- **Rate Limiting** :
  - Protection des routes d'authentification (`/api/auth/login`, `/api/auth/register`) et de dialogue IA (`/api/coach/messages`) via `@fastify/rate-limit`.
- **Variables d'Environnement** :
  - Backend (`apps/api/.env`) : `DATABASE_URL`, `JWT_SECRET`, `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `OLLAMA_URL`, `OLLAMA_MODEL`, `PORT`, `HOST`.
  - Frontend (`mobile-ionic/.env`) : `VITE_API_BASE_URL`, `VITE_MAPBOX_TOKEN`, `VITE_AUTH0_DOMAIN`, `VITE_AUTH0_CLIENT_ID`.
- **Conteneurs Docker** :
  - PostgreSQL / PostGIS 16 (port hôte 5432).
  - Redis 7 Alpine (port hôte 6379).
  - Ollama (port hôte 11434, volume `ollama_data`).

---

## 4. Standards de Développement & Conventions pour les Agents

Toute contribution de code par un agent doit scrupuleusement respecter les règles suivantes :

1. **Documentation Vivante (`AGENTS.md`)** :
   - Tout agent modifiant une architecture, ajoutant une commande essentielle ou instaurant un nouveau standard (sécurité, validation, schéma BD) doit **proactivement mettre à jour ce document `AGENTS.md`** dans sa livraison.

   - **Clôture des tâches alpha** : à la complétion de chaque tâche, mettre à jour **à la fois `AGENTS.md` et [`docs/ALPHA_CHECKLIST.md`](docs/ALPHA_CHECKLIST.md)** dans la même livraison. Consigner ici les changements pertinents d'état, d'architecture ou de conventions ; dans la checklist, cocher uniquement les tâches validées, renseigner les preuves de validation, `Fait par : @nom_user_github` et l'IA / modèle utilisé (ou `sans IA`). Ne jamais inventer une attribution ni déclarer terminée une tâche non vérifiée.

   - **État alpha** : la checklist recense les parcours à recetter (course, quête, suggestions et messagerie privée), l’intégration du raid à livrer et les conditions de distribution et de validation du build candidat.

2. **TypeScript Strict & Typage aux Frontières** :
   - Typage explicite des paramètres, retours de fonctions et structures de données. Aucun `any` implicite.
   - Validation systématique à l'exécution avec des schémas Zod aux frontières (API REST, formulaires).

3. **Tests Automatisés Systématiques** :
   - Backend : `apps/api/vitest.config.mts` limite la découverte aux tests sources `src/**/*.test.ts`. Le build TypeScript exclut ces tests ; les anciennes copies éventuellement présentes dans `dist/` ne doivent jamais être exécutées par Vitest.
   - Tout nouveau service, endpoint ou composant sensible **doit** s'accompagner d'un fichier de test unitaire Vitest (`*.test.ts` ou `*.test.tsx`).
   - Le build et l'intégralité des tests doivent passer au vert avant de considérer une tâche terminée.
   - Pour un parcours entre joueurs, rejouer les actions demandées avec deux comptes distincts et deux sessions navigateur isolées, sur l’API cible. Vérifier ce que voit chaque compte et l’état après relance. Consigner l’instance testée et le résultat de chaque vérification.
   - Avant de fournir un compte de recette, vérifier sa connexion sur l’instance indiquée et préciser où le compte existe. Pour un parcours sur l’instance IUT, vérifier l’accès depuis le réseau IUT ou son VPN.

4. **Protocole de Validation CI Pré-Push OBLIGATOIRE (Zéro échec toléré)** :
   - Avant tout commit ou push, exécuter `npm --prefix mobile-ionic run format`, puis `npm run check` pour vérifier le formatage, le lint, les tests unitaires et les deux builds.
   - Pour lancer aussi les tests d’intégration PostGIS et les scénarios Cypress avec API simulée, utiliser `npm run check -- --recette`. La commande utilise Docker et Chrome, crée sa propre base PostGIS et sert le build sur un port local disponible le temps des tests.
   - Interdiction formelle de commiter ou pousser si la moindre étape échoue ou renvoie un warning.

5. **Style, Formatage & Conventions Git** :
   - Prettier (`npm --prefix mobile-ionic run format`) et ESLint (`npm run lint`).
   - Commits : Conventional Commits en français : `<type>(<scope>): <description concise en minuscules>`.
   - Branches : GitFlow (`feature/...`, `fix/...`). Ne jamais commiter de secrets (`.env`).
   - **Suivi des problèmes non bloquants avant fusion** : pour chaque problème identifié pendant la revue ou la validation d'une branche et reporté après la fusion, ouvrir une issue GitHub avant de fusionner, ou réutiliser une issue existante qui couvre déjà le problème. Décrire le constat, son impact et les conditions dans lesquelles il apparaît, puis lier l'issue dans la pull request. Un problème bloquant doit être corrigé avant la fusion ; l'ouverture d'une issue ne dispense pas des validations obligatoires.

---

## 5. Commandes Essentielles

### Budgets des bundles frontend

- L'écran d'enregistrement est chargé avec `React.lazy` et un état de chargement accessible.
- Les composants de conversation et de profil détaillé sont chargés à l’ouverture de leur écran. Le conteneur Ionic de la page reste monté pendant le chargement.
- `stride-bundle-budgets` dans `mobile-ionic/vite.config.ts` fait échouer le build au-delà de 500 000 octets par chunk JavaScript.
- Seul le chunk nommé `mapbox`, contenant exclusivement Mapbox et les modules virtuels du bundler, dispose d'un budget de 2 100 000 octets : la distribution Mapbox est précompilée et indivisible.
- Les bundles modernes et legacy sont contrôlés. Ne pas désactiver ce contrôle ni relever les budgets pour contourner un échec.
- Le diagnostic de durée `PLUGIN_TIMINGS` de Rolldown est désactivé : la transpilation legacy domine normalement le temps de build. Les autres avertissements et les erreurs de budget restent actifs.

| Action | Commande |
| :--- | :--- |
| **Démarrage Infrastructure (Docker)** | `docker compose -f infrastructure/docker-compose.yml up -d` |
| **Démarrage Backend API (Port 3000)** | `npm run api:dev` *(ou `npm --prefix apps/api run dev`)* |
| **Démarrage Frontend Mobile (Port 5173)** | `npm run dev` *(ou `npm --prefix mobile-ionic run dev`)* |
| **Tests Unitaires Complets (Mono-repo)** | `npm run test` |
| **Tests Unitaires Frontend (Vitest)** | `npm --prefix mobile-ionic run test.unit -- --run` |
| **Tests Unitaires Backend (Vitest)** | `npm run api:test` *(ou `npm --prefix apps/api run test`)* |
| **Compilation TypeScript Backend** | `npm run api:build` *(ou `npm --prefix apps/api run build`)* |
| **Compilation TypeScript & Vite Frontend** | `npm run build` *(ou `npm --prefix mobile-ionic run build`)* |
| **Linter ESLint** | `npm run lint` *(ou `npm --prefix mobile-ionic run lint`)* |
| **Formatage Prettier** | `npm --prefix mobile-ionic run format` |
| **Initialisation BDD PostGIS (PowerShell)** | `Get-Content database/init.sql \| docker compose -f infrastructure/docker-compose.yml exec -T postgres psql -U stride -d stride_quest` |
| **Chargement Jeu de Test / Seed (PowerShell)**| `Get-Content database/seed.sql \| docker compose -f infrastructure/docker-compose.yml exec -T postgres psql -U stride -d stride_quest` |
| **Recette « enregistrer une course » (Cypress, API réelle)** | Dans `mobile-ionic/`, lancer `npx cypress run --browser chrome --spec cypress/e2e/recette-course.cy.ts --config baseUrl=http://127.0.0.1:5173` avec une API de recette et le frontend démarrés. |
| **Validation locale** | `npm run check` |
| **Validation avec PostGIS et Cypress** | `npm run check -- --recette` |
