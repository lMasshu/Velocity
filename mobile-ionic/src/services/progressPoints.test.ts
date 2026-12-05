import { describe, expect, it } from "vitest";
import { formatPointCount, formatProgressPoints } from "./progressPoints";

/** Espace insécable (U+00A0) entre le nombre et l'unité. */
const NBSP = "\u00a0";

/** Séparateur des milliers de `Intl.NumberFormat("fr-FR")` : espace fine insécable (U+202F). */
const NNBSP = "\u202f";

/** Signe moins typographique (U+2212). */
const MINUS = "−";

const NON_FINITE_VALUES = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
];

describe("formatProgressPoints", () => {
  it("écrit la forme longue par défaut, au singulier pour 0 et 1", () => {
    expect(formatProgressPoints(31)).toBe(`31${NBSP}points de progression`);
    expect(formatProgressPoints(2)).toBe(`2${NBSP}points de progression`);
    expect(formatProgressPoints(1)).toBe(`1${NBSP}point de progression`);
    expect(formatProgressPoints(0)).toBe(`0${NBSP}point de progression`);
  });

  it("préfixe un gain par « + » avec signed", () => {
    expect(formatProgressPoints(31, { signed: true })).toBe(
      `+31${NBSP}points de progression`,
    );
    expect(formatProgressPoints(1, { form: "long", signed: true })).toBe(
      `+1${NBSP}point de progression`,
    );
  });

  it("abrège l'unité dans la forme courte", () => {
    expect(formatProgressPoints(31, { form: "short" })).toBe(`31${NBSP}pts`);
    expect(formatProgressPoints(1, { form: "short" })).toBe(`1${NBSP}pt`);
    expect(formatProgressPoints(0, { form: "short" })).toBe(`0${NBSP}pt`);
    expect(formatProgressPoints(31, { form: "short", signed: true })).toBe(
      `+31${NBSP}pts`,
    );
  });

  it("sépare les milliers à la française", () => {
    expect(formatProgressPoints(1234)).toBe(
      `1${NNBSP}234${NBSP}points de progression`,
    );
    expect(
      formatProgressPoints(2_500_000, { form: "short", signed: true }),
    ).toBe(`+2${NNBSP}500${NNBSP}000${NBSP}pts`);
  });

  it("arrondit à l'entier et accorde l'unité après l'arrondi", () => {
    expect(formatProgressPoints(30.6)).toBe(`31${NBSP}points de progression`);
    expect(formatProgressPoints(1.4)).toBe(`1${NBSP}point de progression`);
    expect(formatProgressPoints(1.5)).toBe(`2${NBSP}points de progression`);
    expect(formatProgressPoints(0.4, { form: "short" })).toBe(`0${NBSP}pt`);
  });

  it("traite une valeur non finie comme 0, sans signe", () => {
    for (const value of NON_FINITE_VALUES) {
      expect(formatProgressPoints(value)).toBe(`0${NBSP}point de progression`);
      expect(formatProgressPoints(value, { form: "short", signed: true })).toBe(
        `0${NBSP}pt`,
      );
    }
  });

  it("n'ajoute jamais de signe à zéro, même arrondi depuis une valeur négative", () => {
    expect(formatProgressPoints(0, { signed: true })).toBe(
      `0${NBSP}point de progression`,
    );
    // Math.round(-0,4) vaut -0 : l'affichage ne doit pas devenir « -0 ».
    expect(formatProgressPoints(-0.4)).toBe(`0${NBSP}point de progression`);
    expect(formatProgressPoints(-0.4, { signed: true })).toBe(
      `0${NBSP}point de progression`,
    );
  });

  it("garde le signe moins d'une valeur négative, avec ou sans signed", () => {
    expect(formatProgressPoints(-31)).toBe(
      `${MINUS}31${NBSP}points de progression`,
    );
    expect(formatProgressPoints(-1, { signed: true })).toBe(
      `${MINUS}1${NBSP}point de progression`,
    );
    expect(formatProgressPoints(-1234, { form: "short" })).toBe(
      `${MINUS}1${NNBSP}234${NBSP}pts`,
    );
  });
});

describe("formatPointCount", () => {
  const unit = { singular: "point estimé", plural: "points estimés" };

  it("accorde l'unité fournie et ne signe que sur demande", () => {
    expect(formatPointCount(120, unit)).toBe(`120${NBSP}points estimés`);
    expect(formatPointCount(1, unit)).toBe(`1${NBSP}point estimé`);
    expect(formatPointCount(120, unit, true)).toBe(`+120${NBSP}points estimés`);
  });
});
