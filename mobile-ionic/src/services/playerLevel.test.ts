import { describe, expect, it } from "vitest";
import {
  levelPointsText,
  levelProgress,
  nextLevelText,
  XP_PER_LEVEL,
} from "./playerLevel";

/** Espace insécable (U+00A0), entre le nombre et l'unité et autour de « / ». */
const NBSP = "\u00a0";

/** Séparateur des milliers de `Intl.NumberFormat("fr-FR")` : espace fine insécable. */
const NNBSP = "\u202f";

describe("levelProgress", () => {
  it("nouveau compte : niveau 1, rien d'acquis", () => {
    expect(levelProgress(0)).toEqual({
      level: 1,
      xpInLevel: 0,
      xpToNextLevel: XP_PER_LEVEL,
      percent: 0,
    });
  });

  it("7 000 XP : niveau 8 tout juste atteint", () => {
    expect(levelProgress(7000)).toEqual({
      level: 8,
      xpInLevel: 0,
      xpToNextLevel: 1000,
      percent: 0,
    });
  });

  it("progression au sein du niveau", () => {
    expect(levelProgress(3450)).toEqual({
      level: 4,
      xpInLevel: 450,
      xpToNextLevel: 550,
      percent: 45,
    });
  });

  it("valeurs invalides ramenées à zéro", () => {
    expect(levelProgress(-50).level).toBe(1);
    expect(levelProgress(Number.NaN).xpInLevel).toBe(0);
  });
});

describe("textes de la jauge de niveau", () => {
  it("abrège les points à l'écran et les écrit en entier pour les lecteurs d'écran", () => {
    expect(levelPointsText(levelProgress(3450))).toEqual({
      short: `450${NBSP}/${NBSP}1${NNBSP}000${NBSP}pts`,
      long: `450${NBSP}points de progression sur 1${NNBSP}000`,
    });
    expect(nextLevelText(levelProgress(3450))).toEqual({
      short: `550${NBSP}pts avant le niveau 5`,
      long: `550${NBSP}points de progression avant le niveau 5`,
    });
  });

  it("accorde au singulier et nomme le niveau suivant, pas un rang", () => {
    expect(levelPointsText(levelProgress(7001)).long).toBe(
      `1${NBSP}point de progression sur 1${NNBSP}000`,
    );
    expect(nextLevelText(levelProgress(7999))).toEqual({
      short: `1${NBSP}pt avant le niveau 9`,
      long: `1${NBSP}point de progression avant le niveau 9`,
    });
  });
});
