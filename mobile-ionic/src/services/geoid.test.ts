import { describe, expect, it } from "vitest";
import { ellipsoidToSeaLevelMeters, geoidHeightMeters } from "./geoid";

describe("geoidHeightMeters", () => {
  // Valeurs EGM96 de référence (egm96-universal), à 1,5 m près.
  it.each([
    [49.451, 2.475, 44.73],
    [48.85, 2.35, 44.57],
    [43.3, 5.4, 49.4],
    [0, 0, 17.16],
    [40.7, -74, -32.77],
  ])("à %f, %f vaut environ %f m", (latitude, longitude, expected) => {
    expect(
      Math.abs(geoidHeightMeters(latitude, longitude) - expected),
    ).toBeLessThan(1.5);
  });

  it("accepte les longitudes négatives et les pôles", () => {
    expect(geoidHeightMeters(10, -60)).toBeCloseTo(
      geoidHeightMeters(10, 300),
      6,
    );
    expect(Number.isFinite(geoidHeightMeters(90, 0))).toBe(true);
    expect(Number.isFinite(geoidHeightMeters(-90, 0))).toBe(true);
  });
});

it("ramène l'altitude GPS au niveau de la mer", () => {
  // Sortie du 12/12/2026 : 204 m au GPS du téléphone, 160 m chez Strava.
  expect(ellipsoidToSeaLevelMeters(49.451, 2.475, 204.1)).toBeCloseTo(159, 0);
});
