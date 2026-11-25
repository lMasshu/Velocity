# Checklist alpha — Stride Quest

## Périmètre convenu

- Enregistrer et sauvegarder une course.
- Accomplir une quête.
- Contribuer au combat contre un boss.
- Discuter avec ses amis.
- Découvrir des personnes via les suggestions existantes, sans ajouter de groupes ni de sorties organisées.

## Règle obligatoire de clôture

À la complétion de **chaque tâche**, mettre à jour **ce document et `AGENTS.md` dans la même livraison** :

1. Vérifier les critères de validation avant de cocher la tâche.
2. Décrire le résultat et les preuves de validation (tests, commandes ou vérification sur téléphone).
3. Renseigner **Fait par : @nom_user_github** et **IA / modèle utilisé**, ou `sans IA`.
4. Mettre à jour dans `AGENTS.md` les informations pertinentes sur l'état du projet, son architecture et ses conventions.

Ne pas inventer d'attribution. Un code présent mais non validé reste **à vérifier**, pas terminé.

## État de cette checklist

Le périmètre et les règles de suivi sont définis. L'inventaire détaillé de l'existant et des tâches restantes reste à établir à partir du dépôt ; ce document ne constitue pas encore un audit de préparation à l'alpha.

## Modèle de tâche

### Fiabilité des validations backend

- [x] Séparer les tests sources des copies compilées dans `dist/`.
  - **État** : validé
  - **Priorité** : bloquant alpha pour la validation locale
  - **Validation attendue** : le build API réussit, aucun test n'est émis lors d'un build neuf et `npm run api:test` réussit même avec d'anciennes copies dans `dist/`.
  - **Résultat et preuves de validation** : `npm run api:build` réussi ; build neuf dans `/tmp/opencode/stride-api-build-check` sans fichier `*.test.js` ; `npm run api:test` : 156 tests réussis, 7 ignorés (intégration PostgreSQL), aucune suite de `dist/` exécutée. La première exécution après correction a rencontré un dépassement de 5 s sur `recording HTTP round-trip > accepts the documented mobile wire fixture` ; la relance sans modification a réussi.
  - **Fait par** : à renseigner — utilisateur GitHub non confirmé pour cette tâche
  - **IA / modèle utilisé** : OpenAI / GPT-6.1 Sol Fast
  - **Documentation** : règle de découverte ajoutée à `AGENTS.md`.

### Modèle à copier

- [ ] Intitulé de la tâche
  - **État** : à vérifier / à faire / en cours / validé
  - **Priorité** : bloquant alpha / secondaire
  - **Validation attendue** : à définir
  - **Résultat et preuves de validation** : à renseigner
  - **Fait par** : @nom_user_github — à renseigner
  - **IA / modèle utilisé** : à renseigner, ou `sans IA`
  - **Documentation** : `AGENTS.md` et cette checklist mis à jour à la clôture
