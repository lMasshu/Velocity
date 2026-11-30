# Recette E2E et intégration en CI

Détecter les régressions entre écrans, après relance et lors des reprises réseau ou worker. Les parcours Course, Quête et Raid ont chacun leurs propres comptes et données de test.

Réutiliser Cypress et les tests Vitest/PostGIS avec une infrastructure éphémère. Des tests uniquement simulés seraient plus rapides mais ne vérifieraient pas la persistance ; un seul parcours enchaînant les trois fonctionnalités rendrait les échecs difficiles à isoler. Simuler les positions et les services cartographiques externes lorsque nécessaire ; conserver l’API, PostGIS et RabbitMQ réels pour les comportements qu’ils portent.

Exécuter les intégrations PostGIS et les parcours Cypress sur les PR, avec captures et journaux en cas d’échec. La recette Android native écran éteint reste suivie dans l’issue #56.
