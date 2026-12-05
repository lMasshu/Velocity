import type { LiveRaid } from "../data/liveRaid";
import { formatMetricNumber } from "./formatMetricNumber";
import { formatPointCount, type PointUnit } from "./progressPoints";

/**
 * Présentation d'un raid en défi collectif : mêmes données et mêmes calculs que
 * le serveur. L'objectif commun est `maxHealth`, la progression collective
 * `maxHealth - currentHealth`, la contribution du joueur `personalDamage`.
 */
export interface CollectiveProgress {
  /**
   * Points atteints ensemble, entre 0 et l'objectif. Ne jamais les déduire de la
   * somme des contributions : les points au-delà de l'objectif ne sont pas appliqués.
   */
  reached: number;
  /** Objectif commun, jamais négatif. */
  target: number;
  /** Pourcentage entier, arrondi à l'inférieur, 100 seulement si l'objectif est atteint. */
  percent: number;
  /** Objectif collectif atteint, d'après le statut du serveur. */
  completed: boolean;
}

/** Cycle national, cycle régional, ou événement créé par l'administration. */
export type CollectiveChallengeScope = "national" | "regional" | "event";

/** Espace insécable, avant l'unité et avant « % ». */
const NBSP = " ";

/** Plus haut pourcentage affiché tant que le serveur n'a pas déclaré l'objectif atteint. */
const MAX_PERCENT_BEFORE_COMPLETION = 99;

const SCOPE_LABELS: Record<CollectiveChallengeScope, string> = {
  national: "National",
  regional: "Régional",
  event: "Événement",
};

const CHALLENGE_POINT_UNIT: PointUnit = { singular: "point", plural: "points" };

/**
 * Points atteints : l'objectif moins le reste à faire, bornés entre 0 et
 * l'objectif. Un reste inconnu (valeur non finie) n'affiche aucune progression.
 */
function reachedPoints(target: number, remaining: number): number {
  const reached = target - remaining;
  if (!Number.isFinite(reached)) return 0;

  return Math.min(target, Math.max(0, reached));
}

/**
 * Arrondi à l'inférieur et plafonné à 99 : un arrondi au plus proche afficherait
 * 100 % avec 2 487 501 points sur 2 500 000. Multiplier avant de diviser évite
 * l'erreur de virgule flottante de 57 / 100 × 100, qui vaut 56,99… (56 %).
 */
function progressPercent(
  reached: number,
  target: number,
  completed: boolean,
): number {
  if (completed) return 100;
  if (target === 0) return 0;

  return Math.min(
    MAX_PERCENT_BEFORE_COMPLETION,
    Math.floor((reached * 100) / target),
  );
}

/** Progression collective d'un défi, prête à afficher. */
export function collectiveProgress(
  raid: Pick<LiveRaid, "maxHealth" | "currentHealth" | "status">,
): CollectiveProgress {
  const target = Number.isFinite(raid.maxHealth)
    ? Math.max(0, raid.maxHealth)
    : 0;
  const reached = reachedPoints(target, raid.currentHealth);
  const completed = raid.status === "completed";

  return {
    reached,
    target,
    percent: progressPercent(reached, target, completed),
    completed,
  };
}

/** Portée du défi : sans portée nationale ou régionale, c'est un événement. */
export function collectiveChallengeScope(
  raid: Pick<LiveRaid, "scope">,
): CollectiveChallengeScope {
  if (raid.scope === "national" || raid.scope === "regional") {
    return raid.scope;
  }

  return "event";
}

/** Badge de portée : « National », « Régional » ou « Événement ». */
export function collectiveChallengeScopeLabel(
  raid: Pick<LiveRaid, "scope">,
): string {
  return SCOPE_LABELS[collectiveChallengeScope(raid)];
}

/**
 * « Défi collectif · Bretagne », pour les contextes où le nom seul ne dit pas de
 * quoi il s'agit. Sans nom, le titre se limite à « Défi collectif ».
 */
export function collectiveChallengeTitle(raid: Pick<LiveRaid, "name">): string {
  const name = raid.name.trim();

  return name ? `Défi collectif · ${name}` : "Défi collectif";
}

/** Objectif commun et contributions : « 1 234 points », « 1 point », « 0 point ». */
export function formatChallengePoints(value: number): string {
  return formatPointCount(value, CHALLENGE_POINT_UNIT);
}

/**
 * Valeur de la barre de progression pour les lecteurs d'écran (`aria-valuetext`),
 * à partir du résultat de `collectiveProgress` : « 65 000 points sur 100 000 (65 %) ».
 */
export function collectiveProgressValueText(
  progress: CollectiveProgress,
): string {
  const reached = formatChallengePoints(progress.reached);
  const target = formatMetricNumber(progress.target);
  const percent = `${formatMetricNumber(progress.percent)}${NBSP}%`;

  return `${reached} sur ${target} (${percent})`;
}
