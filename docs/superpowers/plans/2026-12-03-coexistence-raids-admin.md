# Coexistence des raids et du dashboard — plan d’implémentation

> **Exécution :** utiliser `executing-plans` ou `subagent-driven-development` selon le mode retenu.

**Objectif :** réunir les raids événementiels administrés et les raids récurrents dans la même API et dans Défis.

**Architecture :** `cycle_code` distingue les cycles automatiques des raids ponctuels. Les réglages des prochains cycles résident dans `raid_cycle_configs` ; les instances conservent leurs propres PV, XP et illustration. Le traitement GPS garde deux chemins indépendants : événementiel et récurrent.

**Technologies :** Fastify, PostgreSQL/PostGIS, PHP 8.3, Ionic/React.

**Spécification :** règle de coexistence validée en conversation ; les règles de renouvellement sont décrites dans `docs/superpowers/specs/2026-12-03-raids-national-regional-design.md`.

## Contraintes

- Une portion GPS peut créditer le national, un régional et un événementiel éligibles, selon leurs barèmes.
- Les PV et l’XP des cycles ouverts restent figés. Une illustration du dashboard prend le relais de l’illustration embarquée lorsqu’elle est disponible.
- Préserver les données existantes et les modifications locales. Recetter sur une base jetable.

## 1. Intégrer le dashboard et les deux schémas

- [ ] Intégrer `origin/feature/admin-dashboard` en préservant les changements locaux ; résoudre les chevauchements dans `apps/api/src/index.ts`, `apps/api/src/infrastructure/http/app.ts`, le dépôt de raids, les types API et `database/init.sql`.
- [ ] Garder `021_admin_dashboard.sql` et `023_raid_cycles.sql` rejouables. Vérifier l’initialisation d’une base neuve et l’application des migrations sur une base préexistante.
- [ ] Dans `pgLiveRaids.ts`, exposer `imageUrl` avec les champs du cycle ; conserver le crédit indépendant et la sélection d’un seul événement sur une portion.
- [ ] Étendre `pgRaidCycles.integration.test.ts` : un raid circulaire chevauchant deux cycles reçoit des dégâts en plus des deux cycles ; une réconciliation ne le clôture pas prématurément. Exécuter `npm run api:test -- pgRaidCycles pgRaidQueue adminRoutes`.

## 2. Séparer l’administration des événements et des cycles

- [ ] Dans `adminRoutes.ts`, `adminRepository.ts` et `pgAdminRepo.ts`, conserver les actions événementielles et empêcher ces actions d’écraser les PV, les dates ou le territoire d’une instance récurrente.
- [ ] Ajouter la lecture et la mise à jour des configurations récurrentes par code. Valider des PV et XP entiers strictement positifs. Dans une nouvelle migration et dans `init.sql`, ajouter les champs d’illustration facultatifs à `raid_cycle_configs`, avec les mêmes limites MIME et taille que les événements. Réutiliser la validation d’images existante.
- [ ] Dans `PgRaidCycles.reconcile`, copier la configuration d’illustration à l’ouverture du cycle avec les PV et l’XP. Dans le dashboard, distinguer la gestion des événements de celle des prochains cycles.
- [ ] Tester le rejet d’une mutation événementielle sur un cycle et vérifier qu’une mise à jour de configuration modifie uniquement le prochain cycle, y compris après un redémarrage.

## 3. Afficher les événements dans Défis

- [ ] Dans `Defis.tsx`, placer les raids actifs sans `scope` dans **Événements**, puis conserver **Raids récents** en bas, toutes catégories confondues.
- [ ] Dans `liveRaid.ts` et `RaidBossBanner.tsx`, propager l’URL d’image API. Préserver les illustrations embarquées par défaut et la carte standard pour un événement sans image.
- [ ] Vérifier dans `Defis.test.tsx` que les trois catégories actives sont visibles ensemble et qu’un changement de région ne filtre ni les événements ni l’historique.
- [ ] Exécuter les vérifications frontend ciblées, puis `npm run check -- --recette`.
