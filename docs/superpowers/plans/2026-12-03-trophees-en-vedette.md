# Trophées en vedette sur le profil — plan d’implémentation

> **Exécution :** utiliser `superpowers:executing-plans` ou `superpowers:subagent-driven-development`. Les cases suivent l’avancement.

**Objectif :** chaque joueur choisit de zéro à trois trophées gagnés, visibles par les personnes autorisées à consulter son profil.

**Architecture :** enregistrer la sélection ordonnée par compte dans PostgreSQL. Réutiliser le catalogue des accomplissements et le contrôle de visibilité du profil existants. Afficher la même section « Trophées en vedette » sur le profil personnel et sur le profil consulté par un autre joueur.

**Pile :** TypeScript, Fastify, PostgreSQL, React/Ionic et Vitest.

**Règles :** aucun trophée de démo ni choix automatique. Un trophée obtenu peut être choisi même si le bonus XP n’a pas été récupéré. « Cap sur la distance » occupe un seul emplacement et affiche la meilleure médaille obtenue. Les deux anciennes pastilles d’en-tête sont retirées ; le niveau sous l’avatar est conservé.

## 1. Sauvegarder la sélection du joueur

- [ ] Ajouter à `apps/api/src/infrastructure/http/achievements.test.ts` des cas pour une liste ordonnée de trois trophées gagnés, une liste vide, un quatrième choix, un doublon, un identifiant inconnu, un trophée verrouillé et une requête sans session. Une requête invalide doit préserver la sélection précédente.
- [ ] Vérifier que les nouveaux tests échouent avant d’implémenter `PUT /api/players/me/featured-achievements` dans `apps/api/src/infrastructure/http/app.ts`. Contrat : `{ achievementIds: string[] }` en entrée et en sortie, `400` pour une liste invalide, `409` pour un trophée connu mais verrouillé. Utiliser exclusivement l’identifiant du joueur authentifié.
- [ ] Dans `database/init.sql` et `database/migrations/020_featured_achievements.sql`, ajouter une colonne `featured_achievement_ids text[]` à `players`, vide par défaut et avec une contrainte de taille maximale de trois. Étendre `achievementRepository.ts` et `pgAchievementRepo.ts` pour lire et remplacer la liste en une seule écriture atomique. Valider les identifiants avec `achievements.ts` ; représenter les paliers de distance par l’identifiant stable `run-distance`.
- [ ] Exposer `GET /api/players/me/featured-achievements` pour charger uniquement les trophées épinglés dans l’en-tête du profil personnel. Vérifier avec deux comptes que les sélections ne se mélangent pas et qu’une mise à jour concurrente remplace la liste entière.

## 2. Afficher les trophées aux visiteurs autorisés

- [ ] Dans `apps/api/src/infrastructure/http/app.test.ts`, tester qu’un visiteur autorisé reçoit les trophées dans l’ordre choisi et qu’un visiteur bloqué ou sans droit ne reçoit aucun trophée.
- [ ] Ajouter `featuredAchievements` à `GET /api/friends/:id`, après le contrôle de visibilité existant. Ne renvoyer que `id`, `name` et `rarity` (si applicable) des trophées épinglés. Omettre un identifiant obsolète ou un trophée devenu inéligible ; ne jamais exposer les progrès, les XP ou les trophées non sélectionnés.
- [ ] Étendre le DTO dans `mobile-ionic/src/services/apiClient.ts` et afficher les médailles dans `mobile-ionic/src/components/FriendProfileDetails.tsx`. Masquer la section quand la sélection accessible est vide.

## 3. Centraliser les modifications dans l’éditeur de profil

- [ ] Dans `mobile-ionic/src/pages/Profile.test.tsx`, tester l’ajout, le retrait, le blocage du quatrième choix, le rechargement et un échec réseau. En cas d’échec, conserver le dernier état confirmé et permettre de réessayer.
- [ ] Ajouter `apiClient.updateFeaturedAchievements(achievementIds)` et trois emplacements dans `mobile-ionic/src/components/ProfileEditor.tsx`. Chaque liste affiche « Nom — Rareté », propose « Aucun trophée » et exclut les trophées déjà affectés ailleurs. Afficher le compteur et enregistrer tous les choix en une fois.
- [ ] Dans `mobile-ionic/src/pages/Profile.tsx`, charger la sélection pour l’afficher dans l’en-tête, même sans ouvrir l’onglet Accomplissements. Partager le rendu des médailles avec le profil consulté. Ignorer les réponses tardives après un changement de compte.
- [ ] Ajouter un crayon accessible « Modifier le profil » dans l’en-tête du profil personnel. Il ouvre un éditeur qui réutilise les réglages de photo et de sport et contient la sélection de trophées. Les cartes de l’onglet Accomplissements ne contiennent pas de commandes d’épinglage.

## 4. Vérifier la livraison

- [ ] Exécuter `npm run api:test -- achievements`, puis `npm --prefix mobile-ionic run test.unit -- --run Profile.test.tsx FriendProfileDetails.test.tsx`.
- [ ] Tester sur une base jetable : gagner un trophée, épingler trois trophées, recharger, vérifier l’affichage depuis un second compte, puis retirer un trophée et vérifier la mise à jour. Répéter avec un profil inaccessible.
- [ ] Exécuter `npm --prefix mobile-ionic run format`, puis `npm run check -- --recette`. Documenter les contrats d’API dans `docs/api-reference.md`.
