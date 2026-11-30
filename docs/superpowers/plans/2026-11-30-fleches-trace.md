# Flèches de sens sur le tracé de quête — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Afficher des chevrons orientés le long du tracé de quête sur la carte.

**Architecture:** Un module `mapRouteArrows` dessine l'icône de chevron et pose une couche `symbol` sur `route-source`. `Map.tsx` l'appelle dans `renderRouteOnMap`, donc aussi après chaque `style.load`.

**Tech Stack:** React 19, Mapbox GL JS 3.32, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-30-fleches-trace-design.md`

## Contraintes globales

- Aucune nouvelle dépendance.
- Animations ≤ 300 ms et désactivées sous `prefers-reduced-motion` (sans objet ici).
- Le tracé de repli raster doit rester fonctionnel : pas de glyphes de police.
- Prettier, ESLint, Vitest, build Vite doivent passer avant tout commit.

## Review Focus

- Un style rechargé (changement de thème) perd l'image et la couche : elles doivent être reposées sans doublon.
- Un tracé vide ou d'un seul point ne doit pas produire d'erreur Mapbox.
- Un canevas indisponible (test, navigateur restreint) ne doit pas casser la carte.

---

### Task 1: Module d'icône et de couche

**Files:**
- Create: `mobile-ionic/src/services/mapRouteArrows.ts`
- Test: `mobile-ionic/src/services/mapRouteArrows.test.ts`

**Interfaces:**
- Produces:
  - `ROUTE_ARROW_IMAGE_ID = "route-arrow"`, `ROUTE_ARROW_LAYER_ID = "route-arrows"`, `ROUTE_ARROW_SPACING = 55`, `ROUTE_ARROW_MIN_ZOOM = 13.5`
  - `createRouteArrowImage(): ImageData | null`
  - `addRouteArrowLayer(map: mapboxgl.Map, sourceId: string, createImage?: () => ImageData | null): boolean`

- [ ] **Step 1: Write the failing test**

```ts
it("ajoute l'image puis la couche symbol alignée sur la ligne", () => {
  const map = fakeMap();
  expect(addRouteArrowLayer(map, "route-source", () => fakeImage())).toBe(true);
  expect(map.addImage).toHaveBeenCalledWith("route-arrow", fakeImage(), { pixelRatio: 2 });
  expect(map.addLayer).toHaveBeenCalledWith(
    expect.objectContaining({
      id: "route-arrows",
      type: "symbol",
      source: "route-source",
      minzoom: 13.5,
      layout: expect.objectContaining({
        "symbol-placement": "line",
        "symbol-spacing": 55,
        "icon-image": "route-arrow",
        "icon-rotation-alignment": "map",
      }),
    }),
  );
});

it("ne fait rien si le canevas est indisponible", () => {
  const map = fakeMap();
  expect(addRouteArrowLayer(map, "route-source", () => null)).toBe(false);
  expect(map.addLayer).not.toHaveBeenCalled();
});

it("ne duplique pas une couche déjà posée", () => {
  const map = fakeMap({ layer: {} });
  expect(addRouteArrowLayer(map, "route-source", () => fakeImage())).toBe(false);
  expect(map.addImage).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix mobile-ionic run test.unit -- --run src/services/mapRouteArrows.test.ts`
Expected: FAIL, module introuvable.

- [ ] **Step 3: Implement `mobile-ionic/src/services/mapRouteArrows.ts`**

Canevas 24 × 24 logiques à 2×, trait `#020617` de 3,5 px, pointes arrondies, chevron `(14, 6.5) → (24, 12) → (14, 17.5)`. Retourner `context.getImageData(...)` ou `null` si `getContext("2d")` échoue. `addRouteArrowLayer` sort si la couche existe, ajoute l'image si absente, puis la couche.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm --prefix mobile-ionic run test.unit -- --run src/services/mapRouteArrows.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add mobile-ionic/src/services/mapRouteArrows.ts mobile-ionic/src/services/mapRouteArrows.test.ts
git commit -m "feat(carte): dessiner les chevrons de sens du tracé"
```

---

### Task 2: Brancher la couche sur le tracé de quête

**Files:**
- Modify: `mobile-ionic/src/pages/Map.tsx` (`renderRouteOnMap`, après `route-line`)

**Interfaces:**
- Consumes: `addRouteArrowLayer` de la tâche 1.

- [ ] **Step 1: Appeler `addRouteArrowLayer(map, "route-source")` après l'ajout de `route-line`**

L'appel se fait dans le chemin `render()`, qui est déjà rejoué à chaque `style.load`.

- [ ] **Step 2: Vérifier**

Run: `npm --prefix mobile-ionic run lint`
Run: `npm --prefix mobile-ionic run test.unit -- --run`
Expected: 0 erreur, tous les tests passent.

- [ ] **Step 3: Commit**

```bash
git add mobile-ionic/src/pages/Map.tsx
git commit -m "feat(carte): orienter les flèches sur le tracé de quête"
```

---

### Task 3: Vérification visuelle et documentation

- [ ] **Step 1: Lancer une quête Boucle depuis Défis et vérifier les chevrons dans le sens du parcours, puis en mode carte de repli.**
- [ ] **Step 2: Relever le critère dans `AGENTS.md` (section Interaction UX).**
- [ ] **Step 3: Commit**

```bash
git add AGENTS.md
git commit -m "docs(ux): documenter les flèches de sens du tracé"
```
