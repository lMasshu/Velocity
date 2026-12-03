# Spec — Dashboard Admin Externe PHP & Endpoints `/api/admin/*`

## 1. Objectif & contraintes projet
- Créer un dashboard d'administration externe en **PHP 8.3** (`apps/admin-dashboard/`) pour **Stride Quest**, hébergé sur **VM1** avec le reste de la stack Docker Compose.
- Le dashboard ne se connecte **pas** directement à PostgreSQL : toutes les données passent par des endpoints `/api/admin/*` exposés par Fastify (`apps/api`).
- Respecter strictement `AGENTS.md` et `SECURITY.md` :
  - Séparation `apps/api/src/core` (règles métier, ports) et `apps/api/src/infrastructure` (HTTP Fastify, PostgreSQL).
  - Toute évolution SQL existe dans `database/migrations/021_admin_dashboard.sql` **et** dans `database/init.sql`.
  - Aucune authentification basée sur un en-tête client : vérification JWT signé côté serveur + vérification du rôle `admin` en base PostgreSQL.
  - Livraison sur branche `feature/admin-dashboard` vers `develop`, validée par `npm --prefix mobile-ionic run format` et `npm run check`.

## 2. Sécurité & déploiement VM1 (exposition minimale)
- **Zéro exposition publique** (même modèle que RabbitMQ sur `127.0.0.1:15672`) :
  - `infrastructure/deploy/vm1/nginx/nginx.conf` : ajouter `location ^~ /api/admin/ { return 404; }` **avant** `location /api/`.
  - `infrastructure/deploy/vm1/compose.yml` : ajouter le service `admin-dashboard` relié au réseau interne `backend`, publiant uniquement `127.0.0.1:8080:8080` (accès via tunnel SSH `ssh -N -L 8080:127.0.0.1:8080 <vm1>` ou WireGuard).
  - Conteneur PHP durci aligné sur `x-node` : `read_only: true`, `tmpfs` (`/tmp`, `/var/run/apache2`), `cap_drop: [ALL]`, `security_opt: ["no-new-privileges:true"]`, `USER www-data`, `expose_php = Off`.
- **Session PHP :** login via `POST /api/auth/login` + vérification `GET /api/admin/me` ; JWT conservé uniquement côté serveur en session PHP (`HttpOnly`, `SameSite=Strict`), jetons CSRF sur tous les `POST`, en-têtes `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` et CSP stricte sans CDN externe.

## 3. Évolution base de données (`021_admin_dashboard.sql` + `database/init.sql`)
- Sur `players` : ajouter `role` (`'player' | 'admin'`, défaut `'player'`), `account_status` (`'active' | 'suspended' | 'banned'`, défaut `'active'`), `suspended_until TIMESTAMPTZ`, `moderation_note TEXT` (max 1000 car.).
- Table `admin_audit_logs` (`id`, `admin_id`, `action`, `target_type` in `player|report|activity`, `target_id`, `details JSONB`, `created_at`) pour tracer toute action de modération.
- Table `activity_rejections` (`id`, `player_id`, `activity_type`, `distance_meters`, `duration_seconds`, `speed_kmh`, `reason`, `created_at`) pour journaliser les refus d'`AntiCheatService` sans bloquer la réponse client.

## 4. API Fastify (`apps/api`)
- **Règles anti-triche (`core/services/adminSuspectRules.ts`) :**
  - Ne pas dupliquer les plafonds : importer `MAX_SPEED_KMH` depuis `core/entities/activity.ts` (déjà utilisé par `AntiCheatService`).
  - Signaux détectés :
    1. Sorties validées en **zone grise** (>= 70 % de `MAX_SPEED_KMH` sur durée >= 5 min et distance >= 1 km) ou hors plafond historique.
    2. Rafales de rejets `AntiCheatService` dans `activity_rejections` sur 7 jours (>= 3 moyen, >= 6 élevé).
    3. Pics d'XP sur 24h (>= 4000 XP).
    4. Signalements `cheating` ouverts dans `player_reports` et accumulation de blocages dans `player_blocks` (>= 3).
- **Endpoints `/api/admin/*` (`infrastructure/http/adminRoutes.ts` + `pgAdminRepo.ts`) :**
  - `GET /api/admin/me`
  - `GET /api/admin/stats/overview?range=7d|30d|90d` (total joueurs, inscriptions, DAU/WAU/MAU, sorties, km/h/D+/XP, répartition auth Google vs mot de passe, comptes privés, coach IA, séries quotidiennes, répartition sports & sources app/montres, social, signalements ouverts)
  - `GET /api/admin/stats/rpg` (distribution des niveaux, quêtes quotidiennes 7j, raids actifs/récents avec PV & participants, top trophées réclamés)
  - `GET /api/admin/stats/health` (latence PostgreSQL, file `raid_jobs` en attente/échec + dernières erreurs, connexions et états `strava_exports`, rejets `AntiCheatService` récents)
  - `GET /api/admin/reports?status=&reason=` et `PATCH /api/admin/reports/:id` (mise à jour `open|reviewed|dismissed` + entrée `admin_audit_logs`)
  - `GET /api/admin/accounts?q=&status=` (annuaire sans `password_hash` ni `credentials` Strava)
  - `GET /api/admin/suspects` (radar consolidé via `buildSuspectSignals`)
- **Tests :** tests unitaires Vitest sur `adminSuspectRules.ts` et `adminRoutes.ts`, plus tests d'intégration PostgreSQL (`pgAdminRepo.integration.test.ts` utilisant `TEST_DATABASE_URL` et `pgErrors.ts`).

## 5. Dashboard PHP (`apps/admin-dashboard/`) & Direction Artistique
- Reprendre les tokens de `mobile-ionic/src/theme/design-system.css` :
  - 3 palettes supportées (`lime-frost`, `violet-bloom`, `scarlet-snow`) + bascule `light`/`dark` persistée sans FOUC.
  - Contraste AA conforme à `AGENTS.md` : `--sq-accent-text` et `--sq-gold-rpg-text` pour textes/icônes d'accent et dorés, `.sq-tabular` et `.sq-metric-value` sur tous les chiffres.
  - Style anti-slop (voir `docs/superpowers/specs/2026-11-05-theme-mode-and-anti-slop-design.md`) : zéro dégradé néon, pas de card soup, graphiques SVG natifs sans CDN, respect de `prefers-reduced-motion`.
- **Onglet 1 — Performances & Santé :** bandeau KPI, graphiques quotidiens (sorties, inscriptions), répartition sports/sources, économie RPG & raids, santé DB/RabbitMQ (`raid_jobs`)/Strava, social & Coach IA.
- **Onglet 2 — Gestion des comptes & Signalements :**
  - Radar comptes suspects (issu de `/api/admin/suspects`).
  - File des signalements filtrable avec les libellés français exacts de `mobile-ionic/src/services/reportReasons.ts` et traitement (`reviewed` / `dismissed`).
  - Annuaire des comptes avec recherche et boutons de modération (`Avertir`, `Suspendre`, `Bannir`) affichés mais désactivés en prévision de la future feature de sanction.