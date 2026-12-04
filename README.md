# Velocity — Suivi sportif et RPG d’exploration

[![CI](https://github.com/lMasshu/strave-like-rpg/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/lMasshu/strave-like-rpg/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8%2B-blue.svg)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61dafb.svg)](https://react.dev/)
[![Ionic](https://img.shields.io/badge/Ionic%20React-9.0-3880ff.svg)](https://ionicframework.com/)
[![Fastify](https://img.shields.io/badge/Fastify-5.2-000000.svg)](https://fastify.dev/)
[![PostgreSQL](https://img.shields.io/badge/PostGIS-16--3.4-336791.svg)](https://postgis.net/)
[![Redis](https://img.shields.io/badge/Redis-7-dc382d.svg)](https://redis.io/)
[![Capacitor](https://img.shields.io/badge/Capacitor-8.5-119eff.svg)](https://capacitorjs.com/)

![Logo Velocity : un bouclier et une lame dessinent un V en creux](mobile-ionic/public/branding/velocity-logo.svg)

**Velocity** (anciennement Stride Quest) associe le **suivi d’activités sportives géolocalisées** à des quêtes, des trophées et des raids coopératifs.

---

## Fonctionnalités

- **Suivi sportif.** Choix du sport et favoris, notamment trail, VTT et ski de fond. Carte et aperçus GPS, reprise des points collectés écran verrouillé sur Android, sauvegarde hors ligne et fiche de sortie avec statistiques et passages calculés à partir des segments horodatés. Le menu de la fiche regroupe le téléchargement GPX et l’[export vers Strava](docs/export-strava.md) après liaison du compte.
- **Quêtes et progression.** Offres quotidiennes en UTC, objectifs adaptés au sport et gains de quête fixés au départ. Les sorties rapportent de l’XP au temps actif (2 XP par minute) et peuvent déclencher un bonus de régularité. Les accomplissements débloquent des trophées par paliers et des récompenses d’XP ; le profil peut afficher jusqu’à trois trophées en vedette.
- **Amis et profils.** Suggestions à partir des abonnements, des zones GPS fréquentées et des amis en commun. Messagerie privée entre joueurs qui se suivent mutuellement, avec envoi par Entrée et retour à la ligne par Maj+Entrée. Les profils affichent le sport pratiqué et les exploits selon leur visibilité ; blocage et signalement sont accessibles depuis l’application.
- **Maître de Guilde.** Le coach propose des bilans et des conseils calculés côté serveur à partir des sorties, d’un objectif libre et d’une date de course facultative.
- **Raids coopératifs.** Les cycles nationaux et régionaux cohabitent avec les événements créés par les administrateurs. Les sorties dans la zone du boss infligent des dégâts collectifs ; les lots du worker RabbitMQ sont persistés et les reçus peuvent être rejoués.
- **Administration.** Le tableau de bord PHP permet de gérer les raids et leurs visuels, de consulter les indicateurs et de traiter les signalements via l’API dédiée.
- **Interface Velocity.** En-tête harmonisé, fondu entre onglets qui respecte la réduction des animations, et palettes compatibles avec le mode sombre. Le logo au V en creux se décline pour le web, la PWA et Android. Les titres utilisent Space Grotesk, les textes Inter et les chronos JetBrains Mono ; les actions de départ utilisent le vert citron sur texte bleu nuit.

---

## 🏛️ Architecture Réseau Distribuée (2 VM)

L'infrastructure applicative est conçue selon une architecture distribuée à 2 machines virtuelles pour séparer l'exposition publique et la sécurité des données :

```text
               ┌───────────────────────────────┐
               │     Velocity (Mobile Ionic)   │
               └──────────────┬────────────────┘
                              │ HTTPS / WSS
                              ▼
┌─────────────────────────────────────────────────────────────┐
│  VM 1 : Applicative (Seule exposée sur Internet)            │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │              Nginx (Reverse Proxy & TLS)            │   │
│   └───────────────┬─────────────────────────────┬───────┘   │
│           HTTPS   │                       WSS   │           │
│                   ▼                             ▼           │
│   ┌───────────────────────────────┐   ┌─────────────────┐   │
│   │   API REST (apps/api)         │   │ Service         │   │
│   │   - Fastify 5 & TypeScript    │   │ WebSocket       │   │
│   │   - Auth, validation & XP     │   │ - PV Boss live  │   │
│   │   - Moteur Anti-Triche        │   └────────┬────────┘   │
│   └───────────────┬───────────────┘            │            │
│                   │ Publish                    │            │
│                   ▼                            │            │
│           [ RabbitMQ (Broker) ]                │            │
│                   │ Consume                    │            │
│                   ▼                            │            │
│   ┌───────────────────────────────┐            │            │
│   │   Workers de Raid             │            │            │
│   │   - Calcul des dégâts boss    │            │            │
│   └───────────────┬───────────────┘            │            │
└───────────────────┼────────────────────────────┼────────────┘
                    │                            │
════════════════════╪════════════════════════════╪═════════════
                    │ Privé                      │ Privé
┌───────────────────┼────────────────────────────┼────────────┐
│  VM 2 : Données   ▼                            ▼            │
│   ┌───────────────────────────────┐   ┌─────────────────┐   │
│   │   PostgreSQL 16 / PostGIS 3.4 │   │   Redis 7       │   │
│   │   - Tracés LineString 4326    │   │   - PV Boss     │   │
│   │   - Joueurs & Activités       │   │   - Pub/Sub     │   │
│   └───────────────────────────────┘   └─────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

---

## 🚀 Démarrage Rapide

### Prérequis
- **Node.js** : v22 récente (`node -v`)
- **Docker & Docker Compose** : pour la base de données locale
- **Android Studio & OpenJDK 21** : pour la compilation mobile native Android

### 1. Cloner et installer les dépendances
```bash
git clone https://github.com/lMasshu/strave-like-rpg.git
cd strave-like-rpg

# Installer les dépendances du mobile et de l'API
npm --prefix mobile-ionic ci
npm --prefix apps/api ci
```

### 2. Démarrer les bases de données (Docker)
```bash
docker compose -f infrastructure/docker-compose.yml up -d --wait
```
La pile locale démarre PostgreSQL/PostGIS (`localhost:5432`), Redis (`localhost:6379`), RabbitMQ (`localhost:5672`) et Ollama (`localhost:11434`). Ces ports ne sont publiés que sur `127.0.0.1`, pas sur le réseau. Avec Docker Engine sous Linux, cette protection demande la version 28.3.3 ou plus récente : avant la 28.0.0, un poste du même réseau local peut joindre ces ports en routant vers les conteneurs, et de la 28.2.0 à la 28.3.2, un rechargement de firewalld rouvre cet accès ([documentation Docker](https://docs.docker.com/engine/network/port-publishing/), [CVE-2025-54388](https://github.com/moby/moby/security/advisories/GHSA-x4rx-4gw3-53p4)). Après une mise à jour de leur publication, relancer la même commande : elle recrée les conteneurs concernés.

Une base neuve est initialisée avec [`database/init.sql`](database/init.sql) et [`database/seed.sql`](database/seed.sql). Si le volume PostgreSQL existe déjà, appliquer les scripts applicables dans [`database/migrations/`](database/migrations/) par ordre de nom avant de relancer l’API. Les fichiers d’initialisation ne sont pas rejoués au redémarrage du conteneur.

### 3. Lancer l'API REST en développement

Copier [`apps/api/.env.example`](apps/api/.env.example) vers `apps/api/.env`, renseigner `DATABASE_URL` et générer un `JWT_SECRET` local. Les paramètres Auth0 et Strava sont facultatifs selon les intégrations testées.

```bash
npm run api:dev
```
*L'API REST Fastify démarre sur `http://localhost:3000`. Diagnostic : `http://localhost:3000/health`.*

### 4. Lancer l'Application Mobile (Web Dev)

Copier [`mobile-ionic/.env.example`](mobile-ionic/.env.example) vers `mobile-ionic/.env` et configurer `VITE_API_BASE_URL` (par défaut `http://localhost:3000`) ainsi que le jeton Mapbox pour la carte.

```bash
npm run dev
```
*L'interface Ionic s'ouvre sur `http://localhost:5173`.*

### 5. Lancer le Dashboard d'Administration (PHP 8.3)

Le dashboard externe (`apps/admin-dashboard/`) consomme uniquement les endpoints `/api/admin/*` de l'API Fastify (aucun accès direct à PostgreSQL) et n'est jamais exposé publiquement.

**1. Promouvoir un compte administrateur en base PostgreSQL** (après inscription du compte sur l'application) :
```sql
-- Appliquer la migration si la base existait déjà : database/migrations/021_admin_dashboard.sql
UPDATE players SET role = 'admin' WHERE email = 'admin@exemple.fr';
```

**2a. En local avec Docker** (l'API tournant sur `localhost:3000`) :
```bash
docker build -f apps/admin-dashboard/Dockerfile -t stride-quest/admin-dashboard .
docker run --rm -p 127.0.0.1:8080:8080 \
  --add-host=host.docker.internal:host-gateway \
  -e API_INTERNAL_URL=http://host.docker.internal:3000 \
  stride-quest/admin-dashboard
```

**2b. En local sans Docker (PHP 8.3 installé)** :
```bash
# Linux / macOS
API_INTERNAL_URL=http://127.0.0.1:3000 php -S 127.0.0.1:8080 -t apps/admin-dashboard/public

# Windows PowerShell
$env:API_INTERNAL_URL = "http://127.0.0.1:3000"
php -S 127.0.0.1:8080 -t apps/admin-dashboard/public
```
*Le dashboard s'ouvre sur `http://127.0.0.1:8080`.*

**3. Sur VM1 (recette / production) via tunnel SSH** :
Le service `admin-dashboard` tourne dans `infrastructure/deploy/vm1/compose.yml` sur `127.0.0.1:8080` (et Nginx renvoie `404` sur `/api/admin/*`). Ouvrez un tunnel SSH puis accédez à `http://127.0.0.1:8080` :
```bash
ssh -N -L 8080:127.0.0.1:8080 vm1
```

---

## 🧪 Tests Automatisés & Qualité

Le projet intègre une suite de tests unitaires et d'intégration automatisés exécutée systématiquement en Intégration Continue (CI) :

```bash
# Lancer les suites Vitest du mobile et de l’API
npm test

# Vérifier lint, types, tests et builds
npm run check

# Ajouter les intégrations PostGIS et les parcours Cypress avec API simulée
npm run check -- --recette
```

---

## 📱 Compilation Android (APK)

L'application mobile se compile en binaire Android natif via **Capacitor 8** :

```bash
# 1. Compiler les assets web
npm run build

# 2. Synchroniser le projet natif Android depuis le dossier mobile
cd mobile-ionic
npx cap sync android

# 3. Compiler l'APK Debug (via Gradle)
cd android
cmd.exe /c "gradlew.bat assembleDebug"   # Sous Windows / WSL
./gradlew assembleDebug                 # Sous Linux natif
```
*L'APK généré est disponible dans : `mobile-ionic/android/app/build/outputs/apk/debug/app-debug.apk`.*  
Consultez le [Guide de Build Android](docs/build-android.md) pour les détails complets.

Pour tester sur un téléphone connecté en USB avec l’API du PC, compiler le web avec `VITE_API_BASE_URL=http://127.0.0.1:3000`, synchroniser Capacitor avec `STRIDE_ANDROID_LOCAL_API=1`, puis utiliser `adb reverse tcp:3000 tcp:3000` et `adb install -r <chemin-vers-app-debug.apk>`.

---

## 📚 Documentation Détaillée

Pour approfondir le fonctionnement du projet, consultez nos guides spécialisés :

- 📐 **[Architecture Réseau & Flux de Données](docs/architecture.md)** : Fonctionnement détaillé des 2 VM, anti-triche et concurrence.
- 👥 **[Guide des Pôles Techniques (SAE)](docs/guide-poles.md)** : Organisation, rôles (Dev, BDD, Workers, Infra) et contrats d'interfaces.
- 🤖 **[Guide de Compilation Android](docs/build-android.md)** : Procédure pas-à-pas, configuration Java 21 et déploiement ADB.
- 📡 **[Référence API REST & RabbitMQ](docs/api-reference.md)** : Spécification des endpoints Fastify et format des messages de file.
- **[Export Strava](docs/export-strava.md)** : liaison OAuth, révocation et exports.
- **[Recette raids Android et RabbitMQ](docs/recette-raid-rabbitmq-android.md)** : suivi GPS et worker de raid.
- **[Déploiement](docs/deploiement.md)** : configuration des VM et migrations.
- **[Identité visuelle Velocity](mobile-ionic/public/branding/)** : logo complet, icône et symboles SVG.
- 📋 **[Directives d'Architecture & Conventions (AGENTS.md)](AGENTS.md)** : Standards de code, TypeScript strict et conventions de commit.

---

## 👥 Équipe & Contexte

Projet réalisé dans le cadre de la **SAE Stride Quest**.

- **Frontend / Mobile** : Ionic React, Mapbox GL JS, Capacitor.
- **Backend / API** : Fastify, TypeScript, Zod, RabbitMQ.
- **Base de Données** : PostgreSQL 16, PostGIS 3.4, Redis 7.
- **Système & Réseau** : Nginx, Docker, architecture 2 VM privées/publiques.
