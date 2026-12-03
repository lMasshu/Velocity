# Carte de boss avec fondu — plan de réalisation

> **Pour la réalisation :** utiliser `executing-plans` et suivre les cases ci-dessous.

**Objectif :** afficher la carte illustrée dans Défis.

**Architecture :** garder le composant Ionic/React et appliquer le fondu en CSS. Livrer l’illustration localement dans le bundle.

**Spec :** `docs/superpowers/specs/2026-12-03-raid-boss-fondu-design.md`

## Contraintes

- Conserver les données de raid et le bouton conditionnel existants.
- Maintenir le contraste même si l’illustration ne charge pas.

## Réalisation

- [ ] Ajouter une illustration de dragon forestier optimisée dans les ressources locales.
- [ ] Modifier `mobile-ionic/src/components/RaidBossBanner.tsx` et `RaidBossBanner.css` pour fondre l’illustration derrière l’identité du boss sans masquer les badges ni gêner l’action.
- [ ] Exécuter `npm --prefix mobile-ionic run test.unit -- --run RaidBossBanner Defis` et vérifier la carte au format mobile et en mode sombre.
