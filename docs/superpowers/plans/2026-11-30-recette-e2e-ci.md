# Recette E2E et intégration en CI — plan

> **Pour l’exécution :** utiliser `executing-plans` ou `subagent-driven-development`. Les étapes sont suivies par cases à cocher.

**Objectif :** automatiser les parcours complets Course, Quête et Raid et les exécuter sur les PR.

**Architecture :** réutiliser Cypress avec une API Fastify et une base PostGIS éphémères. Exécuter Vitest contre PostGIS et utiliser RabbitMQ réel quand le scénario vérifie le redémarrage du worker.

**Stack :** Cypress, Vitest, GitHub Actions, Fastify, PostGIS, RabbitMQ.

**Spec :** [Recette E2E et intégration en CI](../specs/2026-11-30-recette-e2e-ci-design.md).

## Contraintes communes

- Partir de `develop` ; préserver les modifications de la branche raid.
- Comptes isolés par scénario ; aucun service externe nécessaire aux assertions.
- Le GPS simulé ne valide pas le relais natif Android (#56).

## Étapes

**Résultats locaux :** 509 tests mobiles, 303 tests API avec PostGIS et 9 scénarios Cypress ciblés passent. Le parcours Quête sépare la reprise en navigateur et la réussite confirmée par l’API ; la preuve GPS complète n’est pas encore émise par le navigateur dans ce scénario. La suite UX historique est hors du nouveau job : 13 de ses 14 scénarios ont échoué sur l’environnement local et restent à diagnostiquer. Le workflow GitHub Actions n’a pas encore tourné sur cette branche.

- [ ] **CI et baseline.** Dans `.github/workflows/ci.yml`, provisionner PostGIS avec `database/init.sql`, définir `TEST_DATABASE_URL` pour les suites existantes et vérifier qu’elles s’exécutent. Ajouter un job Cypress avec l’API et le front démarrés, vérification de disponibilité et publication des captures et logs sur échec. Valider d’abord les specs Cypress existantes.
- [ ] **Course.** Étendre `mobile-ionic/cypress/e2e/recette-course.cy.ts` : partir de l’Accueil, vérifier la carte au premier clic, démarrer et tracer plusieurs positions, contrôler la progression, mettre en pause puis reprendre, interrompre l’envoi à la sauvegarde, relancer et vérifier une seule activité avec tracé dans le profil. Conserver les cas vélo, refus GPS et annulation.
- [ ] **Quête.** Ajouter `mobile-ionic/cypress/e2e/recette-quete.cy.ts` : démarrer une quête de distance depuis Défis, enregistrer une partie du déplacement, relancer et reprendre, atteindre l’objectif et vérifier la confirmation puis le quota quotidien après relance. Utiliser une date et des positions déterministes.
- [ ] **Raid.** Ajouter `mobile-ionic/cypress/e2e/recette-raid.cy.ts` pour les contributions de deux comptes et la convergence des PV. Compléter `apps/api/src/infrastructure/repositories/postgres/pgRaidQueue.test.ts` ou ajouter un test d’intégration du worker pour interrompre la consommation avec un lot durable en attente, relancer le worker et vérifier que le rejeu du même identifiant ne retranche pas deux fois les PV.
- [ ] **Validation.** Exécuter formatage, lint, suites mobiles et API, builds, intégrations avec `TEST_DATABASE_URL` et Cypress contre l’environnement éphémère ; consigner le résultat réel dans `AGENTS.md` et `docs/ALPHA_CHECKLIST.md`.
