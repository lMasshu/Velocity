import { SPORTS, type SportType } from "../../services/activityStats";
import type {
  LeaderboardEntryDto,
  LeaderboardFilter,
} from "../../services/apiClient";
import { formatChallengePoints } from "../../services/collectiveChallenge";
import { formatDistanceKm } from "../../services/friendActivityFormat";
import { formatProgressPoints } from "../../services/progressPoints";
import { isSportType } from "../../services/workoutSport";

/**
 * Choix du classement entre amis : la distance d'un seul sport (des kilomètres à vélo et à
 * pied ne se comparent pas), les points de progression ou la contribution aux défis
 * collectifs, ces deux derniers tous sports confondus (#198).
 */
export type LeaderboardChoice = SportType | "points" | "contribution";

/** Classements qui ne dépendent pas du sport, proposés après la liste des sports. */
export const OTHER_LEADERBOARDS: {
  id: "points" | "contribution";
  label: string;
}[] = [
  { id: "points", label: "Points de progression" },
  { id: "contribution", label: "Contribution aux défis collectifs" },
];

export function isLeaderboardChoice(
  value: unknown,
): value is LeaderboardChoice {
  return value === "points" || value === "contribution" || isSportType(value);
}

/** Paramètres envoyés à `GET /api/friends/leaderboard`. */
export function leaderboardFilter(
  choice: LeaderboardChoice,
): LeaderboardFilter {
  if (choice === "points" || choice === "contribution")
    return { metric: choice };
  return { metric: "distance", sport: choice };
}

/**
 * Valeur classée d'une ligne. `short` (« 120 pts ») seulement dans un affichage compact
 * doublé de la forme longue pour les lecteurs d'écran.
 */
export function leaderboardScore(
  entry: LeaderboardEntryDto,
  choice: LeaderboardChoice,
  form: "long" | "short" = "long",
): string {
  if (choice === "points")
    return formatProgressPoints(entry.progressPoints, { form });
  if (choice === "contribution")
    return formatChallengePoints(entry.contribution);
  return formatDistanceKm(entry.distanceMeters);
}

/** Sous-titre de la carte : « Toi et tes amis · Vélo, distance de la semaine ». */
export function leaderboardSubtitle(choice: LeaderboardChoice): string {
  if (choice === "points")
    return "Toi et tes amis · points de progression de la semaine";
  if (choice === "contribution") {
    return "Toi et tes amis · contribution aux défis collectifs de la semaine";
  }
  const sport = SPORTS.find(({ id }) => id === choice)?.label ?? "Course";
  return `Toi et tes amis · ${sport}, distance de la semaine`;
}
