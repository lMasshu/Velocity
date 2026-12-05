# Accomplir une quête — Plan d’implémentation alpha

> **Pour l’exécution :** utiliser `superpowers:executing-plans` ou `superpowers:subagent-driven-development`. Les étapes sont à cocher après vérification.

**Objectif :** proposer chaque jour Boucle, Découverte et Défi de distance, limiter le joueur à une quête par jour et vérifier chaque mode sur téléphone avec le GPS réel.

**Architecture :** conserver le générateur de tracés pour Boucle et Découverte. Distinguer dans la progression l’objectif à points de passage et l’objectif de distance sans tracé imposé. Confier à l’API authentifiée et à PostgreSQL le contrôle du quota par compte.

**Stack :** Ionic React, Capacitor Geolocation, TypeScript, Vitest.

**Spécification :** [checklist alpha, tâche 3](../../ALPHA_CHECKLIST.md#3-réussir-un-défi-du-jour).

## Contraintes

- Recette sur téléphone physique avec la simulation désactivée ; le navigateur sert au diagnostic.
- Pour Boucle et Découverte, points requis validés dans l’ordre, rayon de 50 m, précision GPS acceptée jusqu’à 50 m. Conserver le calcul actuel du délai pour les quêtes avec tracé.
- Utiliser le build Android et l’environnement de recette de la tâche 1 pour la validation finale.
- Le délai actuel est `max(5, ceil(durée estimée en minutes × 1,5)) × 60` secondes. L’échéance exacte appartient à l’état d’échec.
- Le résultat confirmé par l’API doit rester cohérent avec le HUD. La persistance de l’XP n’est pas un critère de la tâche 3.

## Choix du jour

| Quête | Condition de réussite |
| --- | --- |
| **Boucle** | Atteindre les étapes obligatoires dans l’ordre, puis revenir au départ. |
| **Découverte** | Atteindre un véritable point d’intérêt accessible. |
| **Défi de distance** | Atteindre la distance cible (par exemple 3 km) avec une trace GPS filtrée, en choisissant librement son chemin. |

Retirer **Itinéraire** de la sélection quotidienne et de son mode aléatoire s’il reste accessible au joueur. La fixture linéaire de la section 1 peut rester le temps d’isoler le test d’expiration.

**Quota confirmé :** seule la réussite consomme le quota. Une seule tentative active à la fois ; après abandon ou expiration, le joueur peut retenter ou choisir une autre quête. Le serveur fixe le jour en UTC et borne l’échéance à minuit UTC. Pour le défi libre, la durée estimée est de 12 min/km à pied ou 4 min/km à vélo, avec le même facteur de marge que les autres quêtes.

**Reprise et réseau :** le lancement exige l’API et un relevé GPS suffisamment précis. Une fois l’objectif atteint, la preuve est conservée sur l’appareil et renvoyée automatiquement ; l’API l’évalue d’après l’échéance et le jour d’origine. Avant la réussite, Défis permet de reprendre la tentative sur le même appareil avec les relevés déjà captés et l’échéance d’origine. La capture GPS en arrière-plan n’est pas garantie.

## Bloqueurs et ordre de mise en œuvre

1. **Sécuriser la progression existante.** Dans `questProgress.ts`, le dernier fix peut donner la victoire à l’échéance (section 1). La boucle `while` autorise aussi un seul fix à franchir plusieurs points proches ; les points peuvent coïncider après recalage sur le tracé. Vérifier la séparation des étapes d’une Boucle, y compris départ et arrivée. `useQuestRun.ts` ne transmet pas l’horodatage du fix à la règle de progression : définir et tester le rejet des positions périmées.
2. **Rendre le quota durable.** `Map.tsx` conserve la quête active en mémoire et le callback de fermeture ne remonte pas le résultat. Aucune route `/api/quests` ni table dédiée n’a été identifiée. Avant de verrouiller l’UI, définir les opérations authentifiées de consultation, démarrage et clôture ; stocker le jour, la tentative, l’objectif figé et son statut dans `database/init.sql` et une migration. Appliquer atomiquement la politique retenue par compte/jour et rendre la clôture idempotente. Définir la preuve reçue par l’API : un booléen `success` du HUD seul ne suffit pas à vérifier l’objectif.
3. **Découpler le Défi de distance du routage.** `GeneratedQuest`, le chrono, la carte et le HUD supposent aujourd’hui un tracé. Introduire un objectif sans `route` ni checkpoints, avec distance cible et délai explicite. Réutiliser le filtrage de l’enregistrement sportif ; son cumul actuel ne reçoit les positions qu’en état `recording` et peut inclure des mètres antérieurs à la quête. Accumuler uniquement les segments valides de la tentative, sans ajouter de distance sur un saut GPS ni relier deux positions séparées par une perte de signal.
4. **Afficher les trois options et gérer les indisponibilités.** `QuestGeneratorModal.tsx` génère une seule quête à la demande. Préparer Boucle et Découverte indépendamment, avec reprise par option en cas d’erreur de routage ou de GPS indisponible. `questGenerator.ts` peut aujourd’hui fabriquer un lieu nommé à partir de coordonnées aléatoires : ne pas proposer cette solution comme Découverte. Afficher une indisponibilité explicite si aucun POI réel et accessible n’est trouvé. Le Défi doit rester proposable sans réponse du fournisseur de routage, sous réserve des règles de démarrage côté API.
5. **Recetter le cycle de vie.** Le HUD est monté par `Map.tsx` et son chrono est initialisé au montage. Vérifier écran éteint, retour d’arrière-plan et relance : récupérer l’état serveur et appliquer l’échéance initiale. Ne pas supposer que la capture GPS continue en arrière-plan ; tester sur l’APK avant de promettre cette capacité.

## Points de vigilance

- Un fix GPS peut arriver entre l’échéance et le tick suivant : la règle métier doit trancher sans attendre le tick.
- Une quête déjà terminée doit conserver son résultat lors des mises à jour suivantes.
- Le HUD indique le **point visé**, pas le nombre de points validés. Au démarrage, `Point 1/N` correspond à zéro point acquis.
- Pour une boucle, le retour au départ ne doit pas réussir tant qu’un point intermédiaire obligatoire manque.
- La croix du HUD abandonne la quête via `onFinish`, qui retire `activeQuest` dans `Map.tsx`. Vérifier le comportement par cette action, accessible au joueur.

## 1. Corriger la priorité de l’expiration

**Fichiers :** `mobile-ionic/src/services/questProgress.ts` et `mobile-ionic/src/services/questProgress.test.ts`.

- [ ] Ajouter les assertions suivantes dans `questProgress.test.ts`, en réutilisant la quête linéaire existante (un seul point à `FAR`, délai de 300 s) et `fix(FAR)` (précision de 5 m).

  ```ts
  it.each([
    { elapsed: 299.9, status: "success", checkpointIndex: 1 },
    { elapsed: 300, status: "failed", checkpointIndex: 0 },
    { elapsed: 300.1, status: "failed", checkpointIndex: 0 },
  ])("applique l’échéance au fix final reçu à $elapsed s", ({
    elapsed,
    status,
    checkpointIndex,
  }) => {
    const next = advanceQuestRun(
      createQuestRun(linearQuest),
      linearQuest,
      fix(FAR),
      elapsed,
    );

    expect(next.status).toBe(status);
    expect(next.checkpointIndex).toBe(checkpointIndex);
    if (status === "failed") expect(next.remainingSeconds).toBe(0);
  });
  ```

- [ ] Exécuter `npm --prefix mobile-ionic run test.unit -- --run src/services/questProgress.test.ts`. Attendu avant correction : le cas `299.9` passe ; les cas `300` et `300.1` échouent avec `success` au lieu de `failed`.
- [ ] Dans `advanceQuestRun(state: QuestRunState, quest: GeneratedQuest, fix: PositionFix | null, elapsedSeconds: number): QuestRunState`, garder le retour immédiat pour un état terminal. Après le calcul du temps restant, si celui-ci vaut zéro, retourner l’état précédent avec `status: "failed"`, `remainingSeconds: 0` et le nouvel `elapsedSeconds`. Traiter les positions et calculer la réussite uniquement après ce retour. Supprimer la branche d’expiration désormais redondante en fin de fonction.
- [ ] Vérifier qu’un tick sans fix à `300` s produit aussi `failed`. Appliquer ensuite un fix valide à cet état et vérifier que l’état reste identique. Vérifier symétriquement qu’un tick reçu après un succès ne le transforme pas en échec. Réutiliser les assertions existantes si elles couvrent ces cas.
- [ ] Relancer la suite. Vérifier aussi qu’un point ultérieur ne valide pas le point courant s’ils sont suffisamment éloignés, qu’un point à plus de 50 m ne fait pas progresser et qu’une précision nulle ou supérieure à 50 m ne valide rien, en réutilisant les tests existants qui couvrent déjà ces règles.

## 2. Recetter le parcours sur téléphone et corriger les écarts

**Fichiers à examiner selon le résultat :** `mobile-ionic/src/pages/Map.tsx` pour le démarrage et la fermeture, `mobile-ionic/src/hooks/useQuestRun.ts` pour les positions et le chrono, `mobile-ionic/src/components/QuestRunHud.tsx` pour la progression et le résultat, `mobile-ionic/src/services/questGenerator.ts` si le tracé ou les points générés posent problème.

- [ ] **Préparation :** installer l’APK via le [guide Android](../../build-android.md), se connecter avec un compte de recette et autoriser la localisation précise. Choisir une zone dégagée et un itinéraire accessible avec des points espacés. Vérifier que la simulation est désactivée et que `Marche simulée (Admin)` n’apparaît pas. Utiliser une nouvelle quête pour chaque scénario.
- [ ] **Réussite :** depuis la carte, générer puis accepter une boucle courte avec au moins un point intermédiaire. Au départ, constater `Point 1/N` et l’absence de succès malgré la proximité de l’arrivée. Atteindre les points requis dans l’ordre ; vérifier le changement de point visé aux étapes intermédiaires. Revenir au départ avant l’échéance et vérifier l’alerte `Quête réussie !`. Appuyer sur `OK` et vérifier la fermeture du HUD.
- [ ] **Hors rayon :** choisir un point intermédiaire pour que le changement de compteur soit observable. Rester par exemple à 80 m du point par un bon signal GPS ; attendre plusieurs nouvelles positions et vérifier que le point visé ne change pas. S’approcher à moins de 20 m, attendre une position précise et vérifier le passage au point suivant. Les valeurs de 80 m et 20 m donnent une marge sur le terrain ; le seuil de l’application reste à 50 m.
- [ ] **Reprise et abandon :** après le premier point, fermer le suivi et reprendre la quête depuis Défis. Vérifier l’étape et l’échéance d’origine, y compris après relance. Ensuite, abandonner explicitement depuis Défis et démarrer une nouvelle tentative avec son propre chrono.
- [ ] **Expiration :** rester hors rayon du dernier point jusqu’à l’échéance. Vérifier l’alerte `Quête échouée`, puis rejoindre le dernier point sans constater de succès. Refaire le scénario en mettant l’application en arrière-plan avant l’échéance et en revenant après ; vérifier que la première position reçue au retour ne peut pas valider la quête.
- [ ] Pour chaque écart observé, ajouter d’abord un test de régression au niveau concerné (`questProgress.test.ts`, `useQuestRun.test.ts` ou `QuestRunHud.test.tsx` selon la cause), corriger, puis rejouer le scénario sur téléphone.

Si la progression diffère entre les tests et le téléphone, relever le point visé, le temps restant, la précision GPS observée et l’état de la simulation. `Map.tsx` fournit `workout.metrics.currentPosition` et `workout.metrics.simulating` au HUD : vérifier d’abord cette entrée avant de modifier les seuils ou le générateur.

## 3. Valider et clôturer

- [ ] Tester Découverte avec un POI réel et sans POI disponible. Simuler un échec du fournisseur de routage et vérifier que le Défi reste proposable.
- [ ] Tester le Défi sur un trajet libre : en dessous de la cible, à la cible, à l’échéance, avec positions périmées, perte de signal et distance sportive acquise avant le lancement.
- [ ] Tester le quota avec deux clients du même compte, deux comptes distincts, deux requêtes concurrentes, une confirmation rejouée après coupure réseau, puis autour du changement de jour. Vérifier la règle retenue après abandon et expiration.

- [ ] Exécuter les tests ciblés du générateur, des règles, du hook et du HUD :

  ```bash
  npm --prefix mobile-ionic run test.unit -- --run \
    src/services/questGenerator.test.ts \
    src/services/questProgress.test.ts \
    src/hooks/useQuestRun.test.ts \
    src/components/QuestRunHud.test.tsx
  ```

- [ ] Exécuter la chaîne pré-push de `AGENTS.md` dans l’ordre : `format`, `format:check`, `lint`, `test.unit -- --run` et `build` côté mobile, puis `npm run api:build` et `npm run api:test` à la racine. Vérifier que chaque commande réussit sans avertissement.
- [ ] Rejouer les scénarios GPS des trois types sur l’APK issu du code validé. Si un échec impose une correction, reconstruire l’APK et rejouer les scénarios.
- [ ] Consigner le commit testé, la version du build, le modèle du téléphone et la version Android, l’état de la simulation, les résultats et les preuves disponibles.
- [ ] Mettre à jour `AGENTS.md` et `docs/ALPHA_CHECKLIST.md` dans la même livraison. Cocher la tâche uniquement quand les critères sont validés ; renseigner le compte GitHub confirmé et l’IA utilisée.
