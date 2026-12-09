import { describe, expect, it } from "vitest";
import {
  easeHeading,
  normalizeHeading,
  screenTopHeading,
  shortestAngleDelta,
} from "./deviceHeading";

const flat = (alpha: number) => ({ alpha, beta: 0, gamma: 0 });

describe("screenTopHeading", () => {
  it("à plat, le cap vaut 360 - alpha (alpha tourne dans le sens antihoraire)", () => {
    expect(screenTopHeading(flat(0))).toBeCloseTo(0);
    expect(screenTopHeading(flat(90))).toBeCloseTo(270);
    expect(screenTopHeading(flat(270))).toBeCloseTo(90);
  });

  it("un quart de tour du téléphone tourne le cap d'un quart de tour", () => {
    const before = screenTopHeading(flat(30))!;
    const after = screenTopHeading(flat(300))!;
    expect(shortestAngleDelta(before, after)).toBeCloseTo(90);
  });

  it("garde le même cap du téléphone posé au téléphone redressé", () => {
    for (let beta = 0; beta <= 110; beta += 10) {
      expect(
        screenTopHeading({ alpha: 270, beta, gamma: 0 }),
        `beta ${beta}`,
      ).toBeCloseTo(90);
    }
  });

  it("ignore l'inclinaison latérale du téléphone posé", () => {
    expect(screenTopHeading({ alpha: 270, beta: 0, gamma: 40 })).toBeCloseTo(
      90,
    );
  });

  it("suit le haut de l'écran en paysage", () => {
    expect(screenTopHeading(flat(0), 90)).toBeCloseTo(90);
    expect(screenTopHeading(flat(0), 270)).toBeCloseTo(270);
  });

  it("n'invente pas de cap quand aucune direction horizontale n'est exploitable", () => {
    // Haut de l'écran incliné vers l'arrière : son reflet horizontal et celui
    // du dos se compensent exactement.
    const beta = (Math.acos((1 - Math.sqrt(5)) / 2) * 180) / Math.PI;
    expect(screenTopHeading({ alpha: 0, beta, gamma: 0 })).toBeNull();
  });
});

describe("shortestAngleDelta", () => {
  it("passe par le nord au lieu de faire le tour", () => {
    expect(shortestAngleDelta(350, 10)).toBe(20);
    expect(shortestAngleDelta(10, 350)).toBe(-20);
    expect(shortestAngleDelta(0, 180)).toBe(180);
  });
});

describe("easeHeading", () => {
  it("se rapproche de la mesure en passant par 0° au lieu de 180°", () => {
    const halfWay = easeHeading(350, 10, 150, 150);
    expect(halfWay).toBeGreaterThan(0);
    expect(halfWay).toBeLessThan(10);
    expect(easeHeading(350, 10, 5000, 150)).toBeCloseTo(10);
  });

  it("reste en place sans temps écoulé", () => {
    expect(easeHeading(90, 120, 0, 150)).toBe(90);
    expect(easeHeading(90, 120, -16, 150)).toBe(90);
  });
});

describe("normalizeHeading", () => {
  it("ramène le cap entre 0 et 360", () => {
    expect(normalizeHeading(-10)).toBe(350);
    expect(normalizeHeading(370)).toBe(10);
    expect(normalizeHeading(-0)).toBe(0);
  });
});
