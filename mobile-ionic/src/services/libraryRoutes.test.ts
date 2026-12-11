import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  distanceFromMeLabel,
  formatKm,
  isLibraryPublication,
  isLibraryRoute,
  isNearbyLibraryRoute,
  isRouteRadius,
  peopleLabel,
  ROUTE_NAME_MAX_LENGTH,
  ROUTE_NAME_MIN_LENGTH,
  routeDisplayTitle,
  routeNameLength,
  routeTitle,
  traceEnds,
  type NearbyLibraryRouteDto,
} from "./libraryRoutes";

/**
 * Service de la bibliothèque de l'API, lu au lancement du test et non importé : le build
 * Docker du front ne copie que `mobile-ionic/`, et son `tsc` vérifie aussi les tests.
 */
const API_ROUTE_LIBRARY_PATH = path.resolve(
  __dirname,
  "../../../apps/api/src/core/services/routeLibrary.ts",
);

const route: NearbyLibraryRouteDto = {
  id: "r1",
  activityType: "run",
  name: null,
  source: "community",
  trace: [
    [
      [4.83, 45.75],
      [4.84, 45.76],
    ],
  ],
  distanceMeters: 5230,
  elevationGainMeters: 40,
  medianDurationSeconds: 1800,
  isLoop: true,
  playerCount: 3,
  completionCount: 5,
  difficulty: "easy",
  distanceFromOriginMeters: 1200,
};

describe("parcours de la bibliothèque", () => {
  it("valide la réponse de l'API", () => {
    expect(isNearbyLibraryRoute(route)).toBe(true);
    const published: Partial<NearbyLibraryRouteDto> = { ...route };
    delete published.distanceFromOriginMeters;
    expect(isLibraryRoute(published)).toBe(true);
    expect(isNearbyLibraryRoute(published)).toBe(false);
    expect(isLibraryRoute({ ...route, activityType: "swim" })).toBe(false);
    expect(isLibraryRoute({ ...route, difficulty: "extrême" })).toBe(false);
    // Tracé vide, morceau d'un seul point, position hors limites, ancien format.
    expect(isLibraryRoute({ ...route, trace: [] })).toBe(false);
    expect(isLibraryRoute({ ...route, trace: [[[4.83, 45.75]]] })).toBe(false);
    expect(
      isLibraryRoute({
        ...route,
        trace: [
          [
            [200, 45],
            [4, 45],
          ],
        ],
      }),
    ).toBe(false);
    const legacy: Record<string, unknown> = {
      ...route,
      coordinates: [
        [4.83, 45.75],
        [4.84, 45.76],
      ],
    };
    delete legacy.trace;
    expect(isLibraryRoute(legacy)).toBe(false);
    expect(isLibraryRoute({ ...route, playerCount: -1 })).toBe(false);
    expect(isLibraryRoute({ ...route, source: "osm" })).toBe(false);
    expect(isLibraryRoute({ ...route, name: 3 })).toBe(false);
    expect(isLibraryRoute(null)).toBe(false);
  });

  it("accepte un parcours partagé par un membre, marqué quand il est à moi", () => {
    const shared = {
      ...route,
      name: "Boucle du parc",
      source: "published",
      playerCount: 0,
      completionCount: 0,
    };
    expect(isNearbyLibraryRoute(shared)).toBe(true);
    expect(isNearbyLibraryRoute({ ...shared, mine: true })).toBe(true);
    expect(isNearbyLibraryRoute({ ...shared, mine: "oui" })).toBe(false);
  });

  it("lit l'état de publication d'une de mes sorties (#203)", () => {
    expect(isLibraryPublication({ state: "available" })).toBe(true);
    expect(isLibraryPublication({ state: "unavailable" })).toBe(true);
    expect(
      isLibraryPublication({
        state: "published",
        routeId: "r1",
        name: "Boucle du parc",
        shown: false,
      }),
    ).toBe(true);
    expect(isLibraryPublication({ state: "published", routeId: "r1" })).toBe(
      false,
    );
    expect(isLibraryPublication({ state: "public" })).toBe(false);
    expect(isLibraryPublication(null)).toBe(false);
  });

  it("compte le nom comme l'API, avec les mêmes bornes", () => {
    expect(routeNameLength("  Boucle   du\tparc  ")).toBe(14);
    // Un émoji compte pour un caractère, comme dans normalizeRouteName.
    expect(routeNameLength("Tour 🚴")).toBe(6);

    const source = fs.readFileSync(API_ROUTE_LIBRARY_PATH, "utf8");
    expect(source).toContain(
      `export const ROUTE_NAME_MIN_LENGTH = ${ROUTE_NAME_MIN_LENGTH};`,
    );
    expect(source).toContain(
      `export const ROUTE_NAME_MAX_LENGTH = ${ROUTE_NAME_MAX_LENGTH};`,
    );
  });

  it("lit les bouts visibles du tracé dans le sens du parcours", () => {
    expect(
      traceEnds([
        [
          [1, 1],
          [2, 2],
        ],
        [
          [3, 3],
          [4, 4],
          [5, 5],
        ],
      ]),
    ).toEqual({ start: [1, 1], end: [5, 5] });
  });

  it("nomme le parcours d'après sa forme et sa distance", () => {
    expect(routeTitle(route)).toBe("Boucle de 5,2 km");
    expect(routeTitle({ isLoop: false, distanceMeters: 12_400 })).toBe(
      "Parcours de 12 km",
    );
    expect(formatKm(950)).toBe("1 km");
  });

  it("préfère le nom d'un itinéraire importé", () => {
    expect(
      routeDisplayTitle({ ...route, name: "Centre-ville – Salouël" }),
    ).toBe("Centre-ville – Salouël");
    expect(routeDisplayTitle({ ...route, name: "  " })).toBe(
      "Boucle de 5,2 km",
    );
    expect(routeDisplayTitle(route)).toBe("Boucle de 5,2 km");
  });

  it("accorde les libellés", () => {
    expect(peopleLabel(1)).toBe("1 personne");
    expect(peopleLabel(1200)).toBe("1 200 personnes");
    expect(distanceFromMeLabel(347)).toBe("à 350 m");
    expect(distanceFromMeLabel(4210)).toBe("à 4,2 km");
  });

  it("n'accepte que les rayons proposés", () => {
    expect(isRouteRadius(10)).toBe(true);
    expect(isRouteRadius(7)).toBe(false);
  });
});
