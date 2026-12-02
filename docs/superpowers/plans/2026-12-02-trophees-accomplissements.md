# Accomplissements, trophées et récompenses — plan d’implémentation

> **Pour les agents :** utiliser `superpowers:executing-plans` ou `superpowers:subagent-driven-development`. Les cases suivent l’avancement.

**Objectif :** remplacer les trophées de démonstration du profil par une collection personnelle basée sur les accomplissements réels, avec des récompenses utilisables dans la progression existante.

**Architecture :** Fastify calcule l’éligibilité à partir des données PostgreSQL déjà confirmées. Le joueur récupère son bonus depuis l’onglet Accomplissements ; PostgreSQL enregistre la récupération et crédite l’XP dans la même transaction. Ionic réutilise `RpgBadgeCard`.

**Pile :** TypeScript, Fastify, PostgreSQL/PostGIS, React/Ionic et Vitest. **Spécification proposée :** les décisions ci-dessous restent à valider avant de coder.

## Première version proposée

Un **accomplissement** est un objectif mesurable. Le **trophée** en est la médaille visible dès que l’objectif est atteint. La **récompense** est un bonus d’XP récupérable une fois, depuis cette même carte.

| Identifiant | Trophée | Condition | Bonus |
|---|---|---|---:|
| `first-activity` | Premier pas | 1 activité enregistrée d’une durée positive | 50 XP |
| `ten-activities` | Régulier | 10 activités enregistrées d’une durée positive | 100 XP |
| `run-distance` | Cap sur la distance | Meilleure distance en une seule course à pied enregistrée, de durée positive | Par palier |
| `first-quest` | Apprenti aventurier | 1 quête quotidienne confirmée | 100 XP |
| `first-raid-hit` | Au combat ! | Au moins 1 dégât effectivement appliqué à un boss | 100 XP |

- Les activités historiques et celles importées d’une montre comptent si elles satisfont les mêmes critères. Les activités en attente ou refusées ne comptent pas. Cette V1 s’appuie sur les activités déjà acceptées par l’API ; elle ne promet pas de distinguer rétroactivement tous les tracés simulés.
- Les trophées sont privés. Aucun bonus automatique, équipement, boutique ou notification globale en V1.
- Les objectifs sont cumulatifs ou fondés sur un meilleur résultat. Aucun reset hebdomadaire ni trophée de niveau : les récompenses ne déclenchent pas de cascade.

### Cap sur la distance : paliers et raretés

| Identifiant du palier | Distance | Rareté | Bonus proposé |
|---|---:|---|---:|
| `first-run-5k` | 5 000 m | Commune (`common`) | 100 XP |
| `first-run-10k` | 10 000 m | Peu commune (`uncommon`) | 150 XP |
| `first-run-20k` | 20 000 m | Rare (`rare`) | 200 XP |
| `first-run-30k` | 30 000 m | Épique (`epic`) | 250 XP |
| `first-run-marathon` | 42 195 m | Légendaire (`legendary`) | 350 XP |

Une seule carte affiche la rareté et le nom du meilleur palier atteint, la progression vers le suivant et les récompenses encore récupérables. Avant 5 km, la carte est verrouillée et présente le premier objectif. Après le marathon, elle affiche « Palier maximal atteint ». Une course de 22 km débloque les trois premiers paliers, chacun avec son propre reçu. Afficher la rareté en toutes lettres, en plus de la couleur du thème ; les trophées uniques restent inchangés.

Partager la palette de rareté des quêtes avec les trophées. Référence confirmée : **Commune (C) → `#FDFEFE`**. Les couleurs des quatre autres raretés sont à reprendre du référentiel des quêtes avant de coder. Vérifier le contraste en mode clair et sombre, notamment pour le blanc de Commune.

## 1. Calculer et exposer la progression

**Fichiers :** créer `apps/api/src/core/services/achievements.ts`, `apps/api/src/core/ports/achievementRepository.ts`, `apps/api/src/infrastructure/repositories/postgres/pgAchievementRepo.ts` ; adapter `apps/api/src/infrastructure/http/app.ts` et `apps/api/src/index.ts`.

- [ ] Définir le catalogue à un seul endroit dans `core/services/achievements.ts`. Définir `AchievementFacts` avec `activityCount`, `longestRunMeters`, `hasCompletedQuest` et `hasAppliedRaidDamage`. Le profil reçoit `{ achievements: AchievementView[] }`, chaque vue contenant `id`, `name`, `description`, `progress`, `target`, `unit` (`'count' | 'meters'`), `xpReward` et `status` (`'locked' | 'claimable' | 'claimed'`). Plafonner la progression au seuil.
- [ ] Implémenter `readFacts(playerId: string): Promise<AchievementFacts>` dans le dépôt PostgreSQL. Compter l’historique complet à partir d’`activities`, sans lire les tracés ni utiliser l’endpoint d’historique paginé. Pour les quêtes, rechercher `completed` dans la tentative courante **et** `attempt_history`. Pour le raid en direct, rechercher une ligne de `raid_contributions` avec `applied_damage > 0`.
- [ ] Exposer `GET /api/players/me/achievements`, authentifié et exclusivement filtré par `req.user.sub`. Garder la lecture sans effet de bord. Tester avec un dépôt injecté via `buildTestApp`; en mode sans PostgreSQL, signaler la fonctionnalité indisponible plutôt que renvoyer de faux trophées.
- [ ] Tests : 4 999 m verrouillent le 5 km, 5 000 m en course le rendent récupérable, 5 000 m à vélo ne comptent pas ; une quête abandonnée ou un lot de raid avec zéro dégât appliqué ne comptent pas ; une quête confirmée dans l’historique compte ; aucun accès sans session ni mélange de deux comptes.
- [ ] Ajouter `familyId: 'run-distance'` et `rarity` aux vues des paliers, depuis le catalogue serveur. Renvoyer le record brut `longestRunMeters` dans la réponse pour la progression de la carte. Tester qu’un record de 22 000 m rend trois paliers récupérables, qu’un record de 42 194 m ne débloque pas le marathon et que 42 195 m le débloque.

## 2. Récupérer la récompense une seule fois

**Fichiers :** `database/init.sql`, `database/migrations/017_achievement_claims.sql`, dépôt PostgreSQL et routes de la tâche 1.

- [ ] Créer `player_achievement_claims` avec `player_id` référencé vers `players` (`ON DELETE CASCADE`), `achievement_id`, `claimed_at` et `xp_awarded`. Utiliser `(player_id, achievement_id)` comme clé primaire. La migration est additive et ne distribue pas d’XP au déploiement.
- [ ] Exposer `POST /api/players/me/achievements/:id/claim`, sans corps. Le service vérifie le catalogue et l’éligibilité côté serveur. Un ID inconnu renvoie `404` ; un trophée verrouillé renvoie `409` avec un code `ACHIEVEMENT_LOCKED`. Pour un trophée déjà récupéré, renvoyer le reçu existant sans réévaluer son éligibilité.
- [ ] Dans le dépôt, insérer la récupération avec `ON CONFLICT DO NOTHING RETURNING`. Seule la transaction qui insère appelle `PgPlayerRepository(client).addExperience`. En cas de conflit, relire le reçu dans une requête séparée dans la même transaction. Renvoyer `{ achievementId, claimedAt, xpAwarded, newlyClaimed }` ; `xpAwarded` désigne le montant enregistré dans le reçu, `newlyClaimed` distingue un premier crédit d’un réessai. La lecture du profil donne priorité à `claimed` même si la source de l’accomplissement disparaît.
- [ ] Tests PostGIS dans `pgAchievementRepo.integration.test.ts` : deux requêtes concurrentes sur deux connexions donnent un seul crédit ; rejouer après perte de réponse rend le même reçu avec `newlyClaimed: false` ; une erreur du crédit annule l’insertion ; deux trophées distincts crédités en parallèle conservent les deux gains. Vérifier la concordance du schéma neuf et du schéma migré sur une base jetable.

## 3. Afficher la collection et la récupération dans Profil

**Fichiers :** `mobile-ionic/src/services/apiClient.ts`, `mobile-ionic/src/pages/Profile.tsx`, `mobile-ionic/src/components/RpgBadgeCard.tsx`, et leurs tests. Retirer `DEMO_BADGES` de `mobile-ionic/src/data/demo.ts` après avoir vérifié ses usages.

- [ ] Ajouter `apiClient.getAchievements()` et `apiClient.claimAchievement(id)` avec les contrats des tâches 1 et 2. Charger la collection à l’ouverture de l’onglet puis au retour sur la vue si l’onglet reste actif. Ignorer les réponses obsolètes après changement de compte. Ne pas bloquer les autres onglets si la fonctionnalité est indisponible.
- [ ] Afficher `Verrouillé` et la progression pour un objectif en cours ; `Trophée obtenu` et le bouton `Récupérer +N XP` si l’objectif est atteint ; `Récompense récupérée` après le crédit. Afficher les distances en km, avec une précision suffisante pour ne pas afficher « 5 / 5 km » à 4 999 m. Le compteur de trophées obtenus inclut `claimable` et `claimed`.
- [ ] Désactiver le bouton pendant l’envoi. Après un succès, passer la carte à `claimed`, puis relire l’XP via `getCurrentPlayer()` indépendamment du chargement des activités et de la montre. Si la réponse est perdue, permettre de réessayer ; si seule l’actualisation de l’XP échoue, garder l’état `claimed`. Ne jamais calculer ni créditer d’XP dans Ionic.
- [ ] Regrouper les cinq paliers sous une seule carte `run-distance`, qui compte pour un trophée dans la collection. Récupérer chaque bonus via l’identifiant du palier. Tester qu’après récupération du bonus de 20 km, ceux de 5 et 10 km restent accessibles et que la carte indique toujours « Rare ».
- [ ] Tests : chargement sans données de démonstration, affichage des trois états, erreur de lecture et bouton `Réessayer`, récupération au clavier, double clic, réponse perdue suivie d’un réessai, actualisation de l’XP et ancienne réponse ignorée après changement de compte.

## 4. Recetter la version

- [ ] Utiliser un compte neuf et un compte avec historique : vérifier les seuils, récupérer une récompense, recharger, puis confirmer que la carte et l’XP sont conservées. Tester aussi le passage de niveau sur un crédit.
- [ ] Sur Android, couper le réseau avant l’envoi d’une sortie éligible. Vérifier que le trophée reste verrouillé avant confirmation et devient récupérable après la synchronisation et la réouverture de l’onglet. Contrôler qu’une seconde session voit la récompense déjà récupérée.
- [ ] Exécuter `npm --prefix mobile-ionic run format`, puis `npm run check -- --recette`. Vérifier que la suite d’intégration de récupération a effectivement été exécutée.
- [ ] Documenter les deux routes dans `docs/api-reference.md` et la règle de crédit atomique dans `AGENTS.md`. Consigner les résultats de recette.
