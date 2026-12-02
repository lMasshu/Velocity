# Cœur applicatif — plan d’implémentation

> **Exécution :** utiliser `executing-plans` ou `subagent-driven-development`, une PR par lot, vers `develop`.

**Objectif :** relier les défis à la progression, clarifier Découverte et afficher le vrai raid sur l’accueil.

**Architecture :** garder les règles d’XP côté API et réutiliser les quêtes quotidiennes, les itinéraires et les données de raid existants. Stack : Fastify, PostgreSQL, Ionic/React, Vitest.

## PR 1 — Difficulté et XP des quêtes quotidiennes

**Barème : 200 XP est la cible pour une quête à la mesure du joueur.** Les paliers de joueur (1–4, 5–9, 10+) déterminent l’objectif de référence de chaque sport et type de quête. Une seule difficulté est attribuée à chaque quête ; elle pilote l’objectif, le badge et la récompense.

| Difficulté | Clé interne | Objectif | XP | Badge |
|---|---|---:|---:|---|
| Accessible | `easy` | × 0,8 | 175 | Vert `#27AE60`, ★☆☆ |
| Intermédiaire | `medium` | × 1 | 200 | Bleu `#2471A3`, ★★☆ |
| Soutenu | `hard` | × 1,2 | 225 | Violet `#7D3C98`, ★★★ |

Le gain de quête est indépendant de l’enregistrement de la sortie, avec confirmation distincte. Exemple hors régularité : une quête Intermédiaire réussie pendant une course enregistrée de 30 min au niveau 1 donne **200 + 30 = 230 XP**. Sans sortie enregistrée, seul le gain de quête est versé ; en cas d’échec de la quête, seule la sortie enregistrée rapporte. Pas de facteur de niveau supplémentaire sur le gain de quête ni de crédit rétroactif.

**Offre quotidienne :** assigner exactement une fois chacune des trois difficultés à Boucle, Découverte et Défi de distance. Faire tourner l’affectation sur trois jours UTC à partir d’une date de référence commune ; la garder stable après rechargement et changement de sport. Chaque type reçoit chaque difficulté une fois par cycle. Une carte intrinsèquement indisponible garde la difficulté assignée ; ne pas réattribuer les autres. La natation à 500 m reste un défi séparé à 200 XP et partage le quota quotidien existant.

| Jour du cycle | Boucle | Découverte | Défi de distance |
|---|---|---|---|
| 1 | Soutenu | Accessible | Intermédiaire |
| 2 | Accessible | Intermédiaire | Soutenu |
| 3 | Intermédiaire | Soutenu | Accessible |

**Hors périmètre :** le barème des sorties et le coût de 1 000 XP par niveau restent inchangés. Le doublement de l’XP des sorties, les récompenses de boss et la courbe à paliers 10/20/30 sont reportés.

**Idée pour plus tard — quête spéciale Légendaire :** réserver le badge doré `(L)`, couleur `#F1C40F`, pour une future quête spéciale. Elle ne fait pas partie de la rotation quotidienne ; ses conditions et sa récompense restent à définir.

- [ ] Créer `apps/api/src/core/services/questConfig.ts` comme source unique du barème : seuils de niveau, objectifs de référence par sport et type, identifiants et libellés de difficulté, multiplicateurs, récompenses, date de référence et rotation, objectif et récompense de natation. Utiliser une configuration TypeScript versionnée, modifiable via une PR. L’API expose au mobile les offres calculées (clé de difficulté, libellé, objectif et XP) ; ne pas recopier le barème dans Ionic. Une modification de configuration touche les nouvelles tentatives, sans modifier l’objectif ni la récompense des tentatives déjà démarrées.

- [ ] Ajouter à `apps/api/src/core/services/xpRules.ts` la règle `questRewardXp(difficulty: QuestDifficulty): number` avec les trois difficultés de l’offre quotidienne ; dans `xpRules.test.ts`, vérifier 175/200/225 XP. Lancer `npm run api:test -- xpRules` avant et après le changement.
- [ ] Construire l’offre côté serveur à partir du jour UTC et du niveau du joueur. Pour chaque type et sport, appliquer le multiplicateur à l’objectif de référence existant ; valider l’objectif de la tentative à partir de l’offre, de sorte que le mobile ne puisse pas déclarer une difficulté ou un gain plus élevé. Figer la difficulté et la récompense dans la tentative au démarrage. Sur Défis, afficher les trois difficultés attribuées et utiliser les objectifs de l’offre pour générer les parcours. Tester le cycle complet, le changement de jour UTC, la stabilité au rechargement, les objectifs par sport et la reprise d’une tentative après changement de jour ou de niveau.
- [ ] Utiliser les mêmes trois catégories en interne et à l’écran : `easy` → « Accessible », `medium` → « Intermédiaire », `hard` → « Soutenu ». Dans `mobile-ionic/src/services/questGenerator.ts`, transmettre la difficulté de l’offre au parcours généré au lieu de la recalculer à partir de la distance brute ; retirer `epic` et `getDifficultyFromDistance` s’ils n’ont plus de consommateurs. Dans `mobile-ionic/src/pages/Defis.tsx`, afficher cette catégorie avec le sport et l’objectif, sur les cartes et à la reprise. Tester qu’un objectif de référence de 12 km à vélo et un objectif de référence de 3 km en course sont tous deux Intermédiaires, puis que les variantes ±20 % affichent Accessible et Soutenu.
- [ ] Afficher la difficulté sous forme de badge compact sur la carte et à la reprise, avec les étoiles et les couleurs du tableau ci-dessus. Conserver le nom de la difficulté pour les lecteurs d’écran. Vérifier le contraste des badges en thème clair et sombre et leur lisibilité sans distinguer les couleurs.
- [ ] Dans `apps/api/src/core/services/dailyQuest.ts`, faire retourner à `finish` la tentative enregistrée (`DailyQuest | null`) plutôt qu’un booléen. Ajouter `xpEarned?: number` à `DailyQuest` : champ absent sur les anciennes tentatives et les abandons. Garder la parité entre mémoire et PostgreSQL.
- [ ] Dans `apps/api/src/infrastructure/repositories/postgres/pgDailyQuestRepo.ts`, verrouiller le joueur dans la transaction de confirmation. Garder la condition actuelle qui réserve le quota au premier succès du jour d’origine ; si la transition réussit, persister la récompense fixée au départ comme `xpEarned` dans le JSON de la tentative gagnante et incrémenter l’XP du joueur avant le commit. Le champ JSON évite une migration. Une erreur sur le crédit annule aussi le changement de statut.
- [ ] Dans `apps/api/src/infrastructure/http/app.ts`, renvoyer la tentative persistée à la première confirmation et au réessai de la même tentative. Faire passer la validation GPS et la natation importée par `finish` ; préserver le réessai d’import lorsque la sortie a déjà été sauvegardée. Laisser intact le crédit propre à la sortie.
- [ ] Dans `dailyQuest.test.ts` côté HTTP et `pgRepositories.integration.test.ts`, couvrir : deux confirmations simultanées d’une même tentative, deux tentatives admissibles le même jour dont une remplacée, une panne de crédit suivie d’un réessai, une preuve différée pour son jour UTC d’origine, une natation importée deux fois et une ancienne réussite rejouée. Vérifier le total joueur et le gain renvoyé, ainsi que l’absence de crédit pour un abandon, une preuve refusée ou hors délai.
- [ ] Dans `mobile-ionic/src/components/QuestRunHud.tsx`, `src/services/workoutOutbox.ts` et `src/pages/Defis.tsx`, propager le gain confirmé via le contrat de quête de `src/services/apiClient.ts`. Afficher « Quête réussie · +X XP » seulement après confirmation serveur, aussi pour une natation confirmée au retour sur Défis. Couvrir dans les tests existants le passage en attente hors ligne, la confirmation et la réponse sans gain des anciennes quêtes.

## PR 2 — Découverte

- [ ] Dans `mobile-ionic/src/services/questGenerator.ts` et `src/services/dailyQuestRoutes.ts`, conserver la réussite à l’arrivée au lieu. Prévisualiser le retour s’il existe, en distinguant clairement la **distance aller requise** de la **distance aller-retour facultative**. La validation serveur reste basée sur l’objectif aller.
- [ ] Dans `mobile-ionic/src/pages/Defis.tsx` et `src/components/QuestTracePreview.tsx`, garder la carte visible avec « Quête indisponible » et désactiver son lancement si aucun lieu ou itinéraire aller n’est disponible. Si seul le retour manque, conserver le lancement de l’aller.
- [ ] Dans `dailyQuestRoutes.test.ts` et les tests de Défis, vérifier l’aller valide avec et sans retour, l’absence de lieu et l’échec du calcul de l’aller. Vérifier que Boucle et Défi de distance restent lançables dans ces deux derniers cas et qu’atteindre le lieu suffit à valider Découverte. Lier l’issue #47 à la PR.

## PR 3 — Raid réel à l’accueil

- [ ] Dans `mobile-ionic/src/pages/Home.tsx`, remplacer le 58 % par les PV du boss actif, en réutilisant la source et la règle de sélection de `src/pages/Defis.tsx`. Charger au premier affichage et au retour sur l’onglet ; réutiliser les données de raid sans demander les polygones de carte. Lier la carte au détail du boss.
- [ ] Dans `mobile-ionic/src/pages/Home.test.tsx`, vérifier que les PV et la jauge reflètent les données reçues, notamment après une contribution et un retour à l’accueil. Distinguer « Aucun raid actif » d’un chargement ou d’une erreur réseau.

## Vérification et livraison

- [ ] Pour chaque PR : lancer les tests ciblés, puis `npm --prefix mobile-ionic run format` et `npm run check`.
- [ ] Pour l’XP : lancer aussi `npm run check -- --recette` avec la base PostGIS jetable pour vérifier le verrouillage, le quota et l’annulation de transaction. Pour le raid : comparer l’accueil et le détail après contribution confirmée.
- [ ] Documenter les résultats dans `AGENTS.md` et `docs/ALPHA_CHECKLIST.md` lors de la clôture des tâches alpha, avec les preuves disponibles.
