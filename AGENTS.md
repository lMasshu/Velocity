# Stride Quest — guide de travail

## Dépôt et démarrage

- Utiliser Node.js 22 récent. Le `package.json` racine délègue aux deux applications : installer séparément avec `npm --prefix mobile-ionic ci` et `npm --prefix apps/api ci`.
- `npm run dev` lance Ionic/Vite (5173). `npm run api:dev` lance Fastify depuis `apps/api/src/index.ts` (3000). Le frontend utilise `VITE_API_BASE_URL` ; l’API exige `DATABASE_URL` et un `JWT_SECRET` d’au moins 32 caractères en production. Copier les exemples `.env` pertinents sans commiter de secrets.
- `docker compose -f infrastructure/docker-compose.yml up -d` démarre les services locaux. `database/init.sql` initialise une base neuve ; toute évolution de schéma doit aussi avoir une migration dans `database/migrations/` pour les bases existantes. Le workflow de déploiement s’applique à `develop` et exécute la migration avant de relancer les services.
- Dans `apps/api/src`, garder les règles métier au niveau `core` et les adaptateurs HTTP/PostgreSQL dans `infrastructure`. Ne pas remplacer les contrôles d’identité par un en-tête fourni par le client : JWT signé et vérification cryptographique des jetons Auth0 côté serveur.
- L’inscription valide la même politique dans `registerSchema` et `evaluatePassword()` : 12 caractères minimum, majuscule, minuscule, chiffre et caractère spécial. Dans le formulaire, garder des clés React distinctes par mode et `autocomplete="current-password"` en connexion pour éviter les conflits d’autofill.

## Vérification et livraison

- Avant commit ou push, exécuter dans l’ordre :
  1. `npm --prefix mobile-ionic run format`, puis `npm --prefix mobile-ionic run format:check`
  2. `npm --prefix mobile-ionic run lint`
  3. `npm --prefix mobile-ionic run test.unit -- --run`
  4. `npm --prefix mobile-ionic run build`
  5. `npm run api:build`, puis `npm run api:test`
- Pour cibler un test : `npm --prefix mobile-ionic run test.unit -- --run useActiveWorkout` ou `npm run api:test -- pgRaidQueue`. Vitest API découvre uniquement `src/**/*.test.ts` ; les copies éventuelles dans `dist/` ne font pas partie de la suite.
- Sans `TEST_DATABASE_URL`, Vitest saute les intégrations PostGIS. Utiliser une base de test jetable initialisée par `database/init.sql`, jamais une base de développement partagée ou de production. `npm test` n’exécute pas Cypress.
- Cypress attend l’API et le front démarrés. Depuis `mobile-ionic`, lancer `npm run test.e2e -- --browser chrome --spec cypress/e2e/recette-course.cy.ts`. Les valeurs par défaut sont `http://localhost:5173` et `http://localhost:3000` ; si les ports changent, configurer `--config baseUrl=…`, `CYPRESS_STRIDE_API_URL`, `VITE_API_BASE_URL` et `CORS_ORIGINS` ensemble.
- Les jobs `Cypress user journeys` exécutent `test.cy.ts`, `recette-course.cy.ts` et `recette-raid.cy.ts` séparément, chacun avec sa propre base, sans annuler les autres jobs en cas d’échec. Pour reproduire le redémarrage du worker de raid, charger `mobile-ionic/cypress/fixtures/live-raid.sql`, compiler l’API, lancer l’API avec `RAID_WORKER_ENABLED=true`, puis donner à Cypress `STRIDE_CYPRESS_WORKER_LOG` (chemin de fichier), `DATABASE_URL` et `AMQP_URL`. Cypress pilote alors le worker : ne pas lancer de second worker sur la même base. Les specs `ux-*.cy.ts` restent hors du job (#61).
- Commits conventionnels en français, branches `feature/...` ou `fix/...`, PR vers `develop` avec `.github/pull_request_template.md`. Avant fusion, lier dans la PR les issues des problèmes non bloquants reportés. Pour une clôture alpha, mettre à jour `AGENTS.md` et [`docs/ALPHA_CHECKLIST.md`](docs/ALPHA_CHECKLIST.md) dans la même livraison ; ne cocher que les tâches vérifiées et renseigner le compte GitHub et le modèle effectivement utilisés.

## Pièges à préserver

- **Navigation Ionic :** les onglets restent montés. Garder un `IonPage` stable autour de `Suspense` pour Carte et Défis ; suspendre GPS et flux de raid hors écran sauf le suivi d’une sortie en cours ou en pause. Réutiliser les zones de raid mises en cache : le polygone peut être beaucoup plus lourd que les PV.
- **GPS Android :** démarrer le service natif pendant que l’app est visible ; accepter les points Capacitor au premier plan et ceux du service quand l’app est masquée. Garder `android.useLegacyBridge: true`. Après changement de plugin, `npx cap sync android` depuis `mobile-ionic` ; pour des assets web seuls, `npx cap copy android` après le build. Cypress simule le GPS ; le relais écran éteint se vérifie sur appareil (#56).
- **Hors ligne :** les files IndexedDB sont isolées par compte. `clientActivityId` dédoublonne la sauvegarde et le crédit d’XP (même transaction) ; conserver les refus `ACTIVITY_REJECTED` dans l’historique sans réessai automatique. Une preuve de quête en attente conserve son jour UTC d’origine ; l’enqueue et le retrait des relevés de reprise partagent une transaction.
- **Raids :** lots durables avant accusé de réception, reçus rejouables, décrément des PV atomique. Activer le worker sur une base existante seulement après `011_raid_queue.sql` ; `npm --prefix apps/api run worker:raid` utilise le build compilé. Voir la [recette RabbitMQ](docs/recette-raid-rabbitmq-android.md).
- **Bundles :** `mobile-ionic/vite.config.ts` contrôle les chunks modernes et legacy : 500 000 octets par défaut, 2 100 000 pour Mapbox seul et 1 400 000 pour Ionic. Ne pas redécouper Ionic : le chargement des classes dans le mauvais ordre a déjà causé un écran blanc. Ne pas relever les budgets pour masquer une régression.
