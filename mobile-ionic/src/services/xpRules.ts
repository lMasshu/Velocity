import type { SportType } from "./activityStats";

/**
 * Estimation de l'XP d'une sortie, affichée pendant l'enregistrement.
 * Même barème que l'API (apps/api/src/core/services/xpRules.ts), sans le bonus de
 * régularité : le serveur fait foi, car lui seul connaît les jours actifs de la semaine.
 */

/** 2 XP par minute active, sans réduction selon la durée. */
const XP_PER_ACTIVE_MINUTE = 2;

const SPORT_XP_FACTOR: Record<SportType, number> = {
  run: 1,
  trail: 1,
  hike: 1,
  swim: 1,
  mtb: 1,
  "cross-country-ski": 1,
  walk: 0.75,
  bike: 0.75,
};

/** Sous cette distance, le joueur n'a pas bougé : la sortie ne rapporte aucune XP. */
const MIN_DISTANCE_METERS = 200;

/** Bonus de dénivelé réservé aux sports de montagne, plafonné. */
const ELEVATION_XP_MAX = 60;
const ELEVATION_BONUS_SPORTS: readonly SportType[] = [
  "trail",
  "hike",
  "mtb",
  "cross-country-ski",
];

/** Part de l'XP conservée : 100 % jusqu'au niveau 5, puis baisse lente, jamais sous 30 %. */
export function levelFactor(level: number): number {
  const safeLevel = Number.isFinite(level) ? Math.max(1, Math.floor(level)) : 1;
  if (safeLevel <= 5) return 1;
  return Math.max(0.3, 1 / (1 + 0.1 * (safeLevel - 5)));
}

export interface OutingXpInput {
  activityType: SportType;
  /** Temps actif (pauses exclues). */
  durationSeconds: number;
  distanceMeters: number;
  elevationGainMeters: number;
  playerLevel: number;
}

/** XP estimée pour la sortie en cours. */
export function estimateOutingXp(input: OutingXpInput): number {
  // Sans déplacement (chrono oublié, quelques mètres de dérive GPS), rien n'est crédité.
  if (!(input.distanceMeters >= MIN_DISTANCE_METERS)) return 0;
  const minutes = Math.max(0, input.durationSeconds) / 60;
  const elevation = Math.max(0, input.elevationGainMeters || 0);

  const timeXp =
    minutes * XP_PER_ACTIVE_MINUTE * SPORT_XP_FACTOR[input.activityType];
  const elevationXp = ELEVATION_BONUS_SPORTS.includes(input.activityType)
    ? Math.min(ELEVATION_XP_MAX, Math.floor(elevation / 10), Math.floor(timeXp))
    : 0;
  return Math.round((timeXp + elevationXp) * levelFactor(input.playerLevel));
}
