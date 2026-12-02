import type { ActivityType } from '../entities/activity.js';

/**
 * Barème d'XP des sorties : le temps actif compte, pas la distance brute.
 * Un niveau coûte toujours 1 000 XP ; c'est le gain qui diminue avec le niveau.
 * Même règle côté appli pour l'estimation affichée pendant la sortie
 * (mobile-ionic/src/services/xpRules.ts).
 */

/**
 * XP par minute active, avant le coefficient du sport. Chaque minute vaut autant,
 * quelle que soit la durée de la sortie ou le nombre de sorties dans la journée.
 */
export const XP_PER_ACTIVE_MINUTE = 2;

/** Rapproche les sports à durée égale : la marche et le vélo demandent moins d'effort par minute. */
export const SPORT_XP_FACTOR: Record<ActivityType, number> = {
  run: 1,
  trail: 1,
  hike: 1,
  swim: 1,
  mtb: 1,
  'cross-country-ski': 1,
  walk: 0.75,
  bike: 0.75,
};

/**
 * Anti-abus, vérifié une fois la sortie terminée : sous cette distance, le joueur n'a pas
 * bougé (chrono oublié, quelques mètres de dérive GPS) et la sortie ne rapporte aucune XP,
 * quelle que soit sa durée. Au-delà, chaque minute compte, même à allure très lente.
 */
export const MIN_DISTANCE_METERS = 200;

/**
 * Bonus de dénivelé : 1 XP par tranche de 10 m de D+, plafonné, réservé aux sports
 * de montagne. Une heure de course sur route et une heure de vélo n'en ont pas.
 */
export const ELEVATION_XP_PER_10M = 1;
export const ELEVATION_XP_MAX = 60;
export const ELEVATION_BONUS_SPORTS: readonly ActivityType[] = [
  'trail',
  'hike',
  'mtb',
  'cross-country-ski',
];

/** Bonus de régularité : versé une fois par semaine, au 3e jour actif. */
export const WEEKLY_BONUS_XP = 100;
export const WEEKLY_BONUS_ACTIVE_DAYS = 3;
/** Une sortie compte comme « jour actif » à partir de ces minutes créditées. */
export const ACTIVE_DAY_MIN_MINUTES = 10;

/** Les jours et semaines (lundi → dimanche) sont comptés à l'heure française. */
export const XP_TIME_ZONE = 'Europe/Paris';

/** Jusqu'à ce niveau, le joueur garde 100 % de ses gains. */
export const FULL_XP_UNTIL_LEVEL = 5;
/** Part minimale conservée, quel que soit le niveau. */
export const MIN_LEVEL_FACTOR = 0.3;

/**
 * Part de l'XP conservée selon le niveau : 100 % jusqu'au niveau 5, puis une baisse
 * lente (67 % au niveau 10, 40 % au niveau 20), jamais sous 30 %.
 */
export function levelFactor(level: number): number {
  const safeLevel = Number.isFinite(level) ? Math.max(1, Math.floor(level)) : 1;
  if (safeLevel <= FULL_XP_UNTIL_LEVEL) return 1;
  return Math.max(MIN_LEVEL_FACTOR, 1 / (1 + 0.1 * (safeLevel - FULL_XP_UNTIL_LEVEL)));
}

/** Niveau à partir de l'XP totale : un niveau tous les 1 000 XP. */
export function levelForExperience(experience: number): number {
  return Math.floor(Math.max(0, experience) / 1000) + 1;
}

/** Minutes actives créditées : toute la durée active, ou 0 si le joueur n'a pas bougé. */
export function creditedMinutes(durationSeconds: number, distanceMeters: number): number {
  if (!(distanceMeters >= MIN_DISTANCE_METERS)) return 0;
  return Math.max(0, durationSeconds) / 60;
}

/** Ce que l'on sait du joueur au moment d'enregistrer la sortie. */
export interface XpContext {
  /** Niveau du joueur avant la sortie. */
  playerLevel: number;
  /** Jours actifs distincts de la semaine de la sortie, sans compter cette sortie. */
  activeDaysThisWeek: number;
  /** Le jour de la sortie est déjà un jour actif grâce à une autre sortie. */
  dayAlreadyActive: boolean;
  /** Le bonus de régularité de cette semaine a déjà été versé. */
  weeklyBonusGranted: boolean;
}

export interface ActivityXpInput {
  activityType: ActivityType;
  durationSeconds: number;
  distanceMeters: number;
  elevationGainMeters: number;
}

/** Détail du gain, enregistré avec la sortie. */
export interface ActivityXp {
  /** XP créditée au joueur. */
  xpEarned: number;
  /** Minutes créditées (servent à compter les jours actifs de la semaine). */
  creditedMinutes: number;
  /** Cette sortie a déclenché le bonus de régularité de la semaine. */
  weeklyBonus: boolean;
}

/** XP d'une sortie selon le barème au temps actif. */
export function computeActivityXp(input: ActivityXpInput, context: XpContext): ActivityXp {
  const minutes = creditedMinutes(input.durationSeconds, input.distanceMeters);
  const timeXp = minutes * XP_PER_ACTIVE_MINUTE * SPORT_XP_FACTOR[input.activityType];
  // Trail et randonnée seulement ; le bonus ne dépasse jamais l'XP du temps.
  const elevationXp = ELEVATION_BONUS_SPORTS.includes(input.activityType)
    ? Math.min(
        ELEVATION_XP_MAX,
        Math.floor(Math.max(0, input.elevationGainMeters || 0) / 10) * ELEVATION_XP_PER_10M,
        Math.floor(timeXp),
      )
    : 0;

  const addsActiveDay = minutes >= ACTIVE_DAY_MIN_MINUTES && !context.dayAlreadyActive;
  const activeDays = context.activeDaysThisWeek + (addsActiveDay ? 1 : 0);
  const weeklyBonus =
    !context.weeklyBonusGranted && addsActiveDay && activeDays >= WEEKLY_BONUS_ACTIVE_DAYS;

  const xpEarned = Math.round(
    (timeXp + elevationXp + (weeklyBonus ? WEEKLY_BONUS_XP : 0)) *
      levelFactor(context.playerLevel),
  );
  return { xpEarned, creditedMinutes: Math.round(minutes * 100) / 100, weeklyBonus };
}

/** Jour de la sortie (AAAA-MM-JJ) à l'heure française. */
export function xpDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: XP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Lundi de la semaine de la sortie (AAAA-MM-JJ), à l'heure française. */
export function xpWeek(date: Date): string {
  const [year, month, day] = xpDay(date).split('-').map(Number);
  const local = new Date(Date.UTC(year, month - 1, day));
  const mondayOffset = (local.getUTCDay() + 6) % 7;
  local.setUTCDate(local.getUTCDate() - mondayOffset);
  return local.toISOString().slice(0, 10);
}
