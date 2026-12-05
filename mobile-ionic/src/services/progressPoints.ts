import { formatMetricNumber } from "./formatMetricNumber";

/** Espace insécable : le nombre et son unité ne se séparent jamais en fin de ligne. */
const NBSP = "\u00a0";

/** Signe moins typographique (U+2212), comme les écarts de dénivelé des passages. */
const MINUS_SIGN = "−";

/** Unité d'un nombre de points : singulier pour 0 et 1, pluriel à partir de 2. */
export interface PointUnit {
  singular: string;
  plural: string;
}

export interface ProgressPointsOptions {
  /**
   * « long » (par défaut) dans les phrases, titres, boutons, liens et noms
   * accessibles. « short » seulement dans un affichage compact non interactif,
   * doublé de la forme longue pour les lecteurs d'écran.
   */
  form?: "long" | "short";
  /** Ajoute « + » devant un gain : « +31 points de progression ». */
  signed?: boolean;
}

const PROGRESS_POINT_UNITS: Record<"long" | "short", PointUnit> = {
  long: { singular: "point de progression", plural: "points de progression" },
  short: { singular: "pt", plural: "pts" },
};

/** « + » devant un gain demandé, « − » devant une perte, rien devant zéro. */
function pointSign(rounded: number, signed: boolean): string {
  if (rounded < 0) return MINUS_SIGN;

  return signed && rounded > 0 ? "+" : "";
}

/**
 * Socle des formateurs de points (progression, défis collectifs) : entier arrondi,
 * une valeur non finie compte pour 0, séparateur des milliers français et espace
 * insécable avant l'unité. L'accord se fait sur la valeur arrondie : 1,4 donne
 * « 1 point », 1,5 donne « 2 points ».
 */
export function formatPointCount(
  value: number,
  unit: PointUnit,
  signed = false,
): string {
  const rounded = Number.isFinite(value) ? Math.round(value) : 0;
  const magnitude = Math.abs(rounded);
  const word = magnitude > 1 ? unit.plural : unit.singular;

  return `${pointSign(rounded, signed)}${formatMetricNumber(magnitude)}${NBSP}${word}`;
}

/**
 * Points de progression du joueur : « 31 points de progression »,
 * « +31 points de progression » avec `signed`, « 31 pts » en forme courte.
 */
export function formatProgressPoints(
  value: number,
  options: ProgressPointsOptions = {},
): string {
  const { form = "long", signed = false } = options;

  return formatPointCount(value, PROGRESS_POINT_UNITS[form], signed);
}
