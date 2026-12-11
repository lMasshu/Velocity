import type { Activity, ActivityType } from '../entities/activity.js';
import type { TeamWeek } from '../entities/team.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/**
 * Semaine d'équipe qui contient `now` : du lundi 00:00:00.000 UTC (inclus) au lundi suivant
 * (exclu). Le serveur la calcule sans fuseau, donc sans effet de l'heure d'été ; l'application
 * affiche les bornes dans le fuseau de l'appareil (en France : du lundi 1 h en hiver, 2 h en
 * été, au lundi suivant). Les trophées comptent aussi leurs semaines en UTC ; l'XP les compte
 * à l'heure de Paris et le classement entre amis à l'heure du téléphone.
 */
export function teamWeek(now: Date): TeamWeek {
  if (Number.isNaN(now.getTime())) throw new RangeError("Date invalide pour la semaine d'équipe.");
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const daysSinceMonday = (now.getUTCDay() + 6) % 7;
  const start = midnight - daysSinceMonday * DAY_MS;
  return { start: new Date(start), end: new Date(start + WEEK_MS) };
}

/**
 * Sortie comptée au classement hebdomadaire : le sport exact de la semaine, commencée dans
 * `[week.start, week.end[` (heure de réalisation, pas de réception). Miroir de la requête
 * PostgreSQL, pour le dépôt en mémoire :
 * `a.activity_type = $sport AND a.started_at >= $start AND a.started_at < $end`.
 */
export function isTeamWeekActivity(
  activity: Pick<Activity, 'activityType' | 'startedAt'>,
  sport: ActivityType,
  week: TeamWeek,
): boolean {
  const startedAt = activity.startedAt.getTime();
  return (
    activity.activityType === sport &&
    startedAt >= week.start.getTime() &&
    startedAt < week.end.getTime()
  );
}
