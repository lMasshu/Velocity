import type { ActivityDto, ActivitySummaryDto } from "./apiClient";
import { computeTotals, PeriodRange, PeriodTotals } from "./activityStats";

/**
 * Prénom du « Bonjour … » de l'accueil : premier mot du pseudo, avec une majuscule.
 * Le compte ne stocke qu'un pseudo : « mathieu_sueur » → « Mathieu », « Hugo_Bike » → « Hugo ».
 */
export function greetingName(username: string): string {
  const first = username
    .trim()
    .split(/[\s_.-]+/)
    .find(Boolean);
  if (!first) return username.trim();
  return first.charAt(0).toLocaleUpperCase("fr-FR") + first.slice(1);
}

/** XP créditée par le serveur : 1 XP par 10 m et 2 XP par mètre de D+ (plafonné à 10 000 m). */
export function activityXp(
  distanceMeters: number,
  elevationGainMeters: number,
): number {
  const elevation = Math.min(Math.max(elevationGainMeters || 0, 0), 10_000);
  return (
    Math.floor(Math.max(0, distanceMeters) / 10) + Math.floor(elevation * 2)
  );
}

/** Sortie qui compte : envoyée au serveur ou en attente d'envoi, mais pas refusée. */
function counts(activity: ActivityDto): boolean {
  return !activity.syncRejection;
}

/**
 * Totaux de la semaine : résumés du serveur, plus les sorties de l'appareil
 * encore en attente d'envoi (hors ligne), sans les compter deux fois.
 */
export function weekTotals(
  summaries: ActivitySummaryDto[],
  local: ActivityDto[],
  range: PeriodRange,
): PeriodTotals {
  const synced = new Set(summaries.map((activity) => activity.id));
  const pending = local.filter(
    (activity) =>
      activity.pendingSync && counts(activity) && !synced.has(activity.id),
  );
  return computeTotals([...summaries, ...pending], range);
}

/** Sortie la plus récente du compte (serveur et appareil confondus), null s'il n'y en a pas. */
export function latestActivity(
  local: ActivityDto[],
  remote: ActivityDto[],
): ActivityDto | null {
  // Une sortie déjà reçue par le serveur prend la place de sa copie locale.
  const byId = new Map<string, ActivityDto>();
  for (const activity of [...local, ...remote]) byId.set(activity.id, activity);
  let latest: ActivityDto | null = null;
  for (const activity of byId.values()) {
    if (!counts(activity)) continue;
    if (
      !latest ||
      Date.parse(activity.startedAt) > Date.parse(latest.startedAt)
    )
      latest = activity;
  }
  return latest;
}
