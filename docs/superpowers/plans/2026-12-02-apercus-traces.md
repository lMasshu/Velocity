# Aperçus cartographiques Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Afficher un aperçu thématique des sorties et des itinéraires de quête disponibles.

**Architecture:** Étendre `ActivityTrace` en composant partagé : il dessine le SVG local même sans fond, et utilise une caméra commune pour aligner le SVG sur une image statique Mapbox. Réutiliser les données de tracé existantes dans les écrans de sortie et de quête.

**Tech Stack:** React, Ionic, TypeScript, SVG, Mapbox Static Images, Vitest.

**Spec:** [Aperçus cartographiques](../specs/2026-12-02-apercus-traces-design.md)

## Global Constraints

- Partir de `develop` synchronisé.
- Garder les couleurs et les surfaces du thème de Stride Quest.
- Le fond distant ne reçoit que la caméra, jamais la polyline ni les points détaillés.
- Pas de dépendance supplémentaire, de changement d’API ou d’exposition de nouveaux tracés.

## Review Focus

- Tracé absent, invalide ou composé d’un seul point : aucune carte.
- Largeurs oblongues et itinéraires verticaux : le tracé reste aligné et cadré.
- Fond indisponible, hors ligne ou sans jeton : SVG toujours visible.
- Changement de thème ou d’itinéraire : l’échec d’une ancienne image ne bloque pas la suivante.
- Quête générique ou défi libre sans géométrie : aucune illustration annoncée comme tracé réel.

### 1. Composant partagé

**Fichiers :** `mobile-ionic/src/components/ActivityTrace.tsx`, `ActivityTrace.css`, `ActivityTrace.test.tsx`, `mobile-ionic/src/services/traceProjection.ts`.

- [ ] Ajouter des assertions ciblées : absence d’image pour un tracé inutilisable ; URL sans overlay ; SVG visible après `error` ; URL claire/sombre distincte ; nouvel itinéraire indépendant d’un échec précédent.
- [ ] Lancer `npm --prefix mobile-ionic run test.unit -- --run ActivityTrace` et vérifier que les nouvelles assertions échouent avant l’implémentation.
- [ ] Conserver le contrat `ActivityTrace({ coordinates, label, className })`. Étendre la projection pour calculer caméra et points SVG en Web Mercator dans le même canevas `640 × 256`, avec marge ; vérifier les traces verticales et horizontales. URL statique sans overlay, avec centre, zoom, style et jeton public existant. Garder l’attribution et la même boîte pour l’image et le SVG ; charger le fond avec `loading="lazy"`. Utiliser le mécanisme de thème existant et les tokens CSS pour le tracé et le contour.
- [ ] Relancer les tests ciblés et vérifier en navigateur que la carte et le tracé restent superposés à plusieurs largeurs.

### 2. Affichage dans les sorties et les quêtes

**Fichiers :** `mobile-ionic/src/pages/Home.tsx`, `Profile.tsx`, `Defis.tsx`, `Parcours.tsx`, `ParcoursDetail.tsx`, `FriendSearch.tsx`, `mobile-ionic/src/components/QuestTracePreview.tsx`, et le point de confirmation d’une quête générée lorsqu’il dispose déjà de `route.coordinates`.

- [ ] Garder le composant commun sur l’accueil et dans l’historique. Recenser les autres cartes de sortie individuelle : les brancher si elles reçoivent déjà un vrai tracé autorisé ; laisser les agrégats et les activités sans coordonnées tels quels.
- [ ] Ajouter une prop `coordinates` facultative à `QuestTracePreview`, du même type que dans `ActivityTrace`. Utiliser `ActivityTrace` pour une géométrie réelle et conserver les métriques existantes. Sur les cartes sans géométrie, laisser l’illustration purement décorative ou n’afficher aucune vignette ; ne pas réutiliser une forme fictive comme itinéraire.
- [ ] Dans `QuestTracePreview.test.tsx`, vérifier que des coordonnées produisent un vrai aperçu et qu’une quête sans géométrie n’a pas d’aperçu annoncé comme tel.
- [ ] Lancer `npm --prefix mobile-ionic run test.unit -- --run ActivityTrace QuestTracePreview Home Profile Defis Parcours` puis `npm --prefix mobile-ionic run build`. Vérifier en navigateur : sortie enregistrée, historique de plusieurs sorties, quête avec et sans itinéraire, thèmes clair et sombre, fond bloqué.
