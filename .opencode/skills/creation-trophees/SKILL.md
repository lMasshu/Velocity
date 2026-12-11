---
name: creation-trophees
description: Use when Stride Quest needs a new trophy, a new achievement tier, a different rarity or threshold, or a regrouping of existing trophies under one progression card.
---

# Créer des trophées dans Stride Quest

Le serveur décide quels objectifs sont atteints et crédite les points de progression. Le profil affiche cette décision. Pour un nouveau trophée, commencer par le fait mesurable déjà disponible, puis choisir son seuil, son titre, sa rareté et sa récompense.

## Où intervenir

| Besoin | Point d’entrée |
|---|---|
| Ajouter une condition déjà mesurée, modifier la rareté ou regrouper des paliers | `apps/api/src/core/services/achievements.ts` : `achievements`, `sportTrophy`, `achievementProgress` |
| Mesurer un nouveau fait serveur | `AchievementFacts` et `PgAchievementRepository.readFacts` dans `apps/api/src/infrastructure/repositories/postgres/pgAchievementRepo.ts` |
| Ajouter une unité, un groupe ou une présentation | `mobile-ionic/src/services/apiClient.ts` (`AchievementDto`) et `mobile-ionic/src/features/profile/AchievementsPanel.tsx` et `mobile-ionic/src/components/AchievementsPanel.css` (partagé avec la vitrine d’un ami) ; couleurs de rareté `.sq-trophy-*` dans `mobile-ionic/src/theme/design-system.css` |
| Adapter la vitrine du profil public (trophées acquis et records) | `apps/api/src/core/services/achievementShowcase.ts` et `mobile-ionic/src/features/friends/FriendTrophies.tsx` |
| Vérifier le contrat HTTP et le crédit unique | `apps/api/src/infrastructure/http/achievements.test.ts` et `apps/api/src/infrastructure/repositories/postgres/pgAchievementRepo.integration.test.ts` |

## Définir l’objectif

1. Écrire la condition avec son sport, son unité et ses bornes : **en une seule sortie** ou **cumulé**, **au moins** ou **strictement plus de**. Si deux critères portent sur une même sortie, les évaluer sur la même ligne, sans combiner deux records séparés.
2. Réutiliser les faits de l’historique confirmé du compte. Les sorties en attente ou refusées ne sont pas des preuves ; les agrégats d’activités excluent les durées nulles. Pour une nouvelle mesure, compléter le dépôt et tester son calcul sur PostGIS. Pour un seuil horaire, préciser le fuseau : les trophées matin/soir existants utilisent `Europe/Paris`, tandis que les séries hebdomadaires et la diversité mensuelle utilisent UTC. Garder la distinction entre ces règles.
3. Créer un `id` stable par récompense. Le catalogue fixe les raretés `common`, `uncommon`, `rare`, `epic`, `legendary` et `sportTrophy` applique le barème sportif associé. Pour décider du seuil, utiliser des données représentatives si elles existent ; sinon présenter le seuil comme un choix de progression.
4. Rédiger le nom et la description sans tutoiement (« une première sortie », pas « ta première sortie ») : le profil public les montre aussi aux autres joueurs.
5. Employer le vocabulaire sportif de #149 : « défi du jour », « défi collectif », « contribution », « points de progression », « membre ». Ni quête, raid, boss, PV, dégâts, aventurier, guilde ou XP : `achievements.test.ts` refuse quête, raid, boss, XP, aventurier et guilde dans chaque nom et chaque description, en mots entiers et ancien palier du 20 km compris.
6. Dire dans la description si le seuil se mesure **en une sortie** ou **au total** : « Marcher au moins 10 km en une sortie. », « Cumuler 25 km de marche. ». Un nom seul ne suffit pas à lever l’ambiguïté.

## Transformer un trophée en paliers

- Utiliser un `familyId` commun si les étapes mesurent la même progression. Préférer un premier objectif accessible, puis des objectifs plus exigeants. Garder séparés un record en une sortie et un cumul.
- Conserver l’`id`, la condition et la récompense du palier existant si seul son regroupement change. Si un nouveau seuil représente un autre accomplissement, lui donner un nouvel `id` et conserver les anciens reçus sous leur ancien objectif. Le remplacement de `first-run-20k` par `first-run-half-marathon` fournit un exemple dans `achievementViews`.
- Pour des paliers mesurables, déclarer les cibles croissantes avec la même unité. Pour un défi à plusieurs critères, chaque palier peut être un fait distinct avec `target: 1` : déclarer alors les entrées dans l’ordre réel des paliers, car le tri stable de l’interface conserve l’ordre du catalogue à cible égale. L’interface montre la condition suivante quand une barre `0 / 1` n’apporterait rien.
- Le meilleur palier détermine la carte et sa couleur. Les bonus précédents encore disponibles restent récupérables séparément. La collection affiche Débloqués avant Verrouillés, Toutes disciplines avant les sports, puis les raretés de Légendaire à Commune.

### Exemple réel : Chasseur de vent

La famille `bike-speed` utilise trois critères sur une sortie vélo : **15 km à plus de 22 km/h**, **20 km à plus de 25 km/h**, puis **25 km à plus de 28 km/h**. Les trois entrées du catalogue ont `target: 1`, des faits distincts et les raretés Commune, Peu commune et Rare dans cet ordre. Le dernier palier garde son identifiant historique `bike-fast`. PostgreSQL teste la distance inclusive et compare la vitesse strictement, par multiplication, sans arrondir la moyenne.

## Vérifier et livrer

- Dans `apps/api/src/core/services/achievements.test.ts`, tester la valeur sous le seuil et au seuil, l’ordre des paliers et la lecture d’un reçu existant si pertinente.
- Si un agrégat change, ajouter sa preuve dans `pgAchievementRepo.integration.test.ts` : compte isolé, données éligibles, bornes exactes, et critères sur la même sortie. Exécuter `npm run check -- --recette` ou cibler l’intégration avec `TEST_DATABASE_URL` pointant sur une base PostGIS jetable.
- Si l’affichage change, couvrir la progression ou le regroupement dans `mobile-ionic/src/features/profile/Profile.test.tsx`. Utiliser `npm run api:test -- achievements` et `npm --prefix mobile-ionic run test.unit -- --run Profile.test.tsx` pour les vérifications ciblées.
- Le crédit existant est atomique et unique par `(player_id, achievement_id)` ; les bons chemins sont `GET /api/players/me/achievements` pour lire et `POST /api/players/me/achievements/:id/claim` pour récupérer. Un ajout au catalogue ne nécessite aucune migration ; une évolution réelle du schéma va dans `database/init.sql` et dans une migration.
- Renommer un trophée ne demande pas de migration non plus : une notification fige le nom du trophée, mais `GET /api/notifications` relit le nom actuel du catalogue par identifiant (`withCurrentTrophyNames` et `currentAchievementName`, ancien palier du 20 km compris), et garde le nom stocké pour un identifiant sorti du catalogue. Conserver l’`id` lors d’un renommage.
