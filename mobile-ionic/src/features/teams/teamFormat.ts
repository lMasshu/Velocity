import { SPORTS, type SportType } from "../../services/activityStats";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import type { TeamRole } from "../../services/teamsDto";

/*
 * Textes des écrans d'équipe (#150) : sports, rôles, compteurs et dates. Les dates de l'API
 * sont en UTC ; elles s'affichent toujours dans le fuseau de l'appareil.
 */

/** Espace insécable : un nombre et son unité ne se séparent pas en fin de ligne. */
const NBSP = "\u00a0";

/** Libellé d'un sport, le même qu'au choix du sport : « Course », « VTT ». */
export function teamSportLabel(sport: SportType): string {
  return SPORTS.find((option) => option.id === sport)?.label ?? "Sport";
}

/** Sport en milieu de phrase : « course », « ski de fond » ; un sigle garde ses capitales. */
export function teamSportNoun(sport: SportType): string {
  const label = teamSportLabel(sport);
  return label === label.toUpperCase()
    ? label
    : label.charAt(0).toLowerCase() + label.slice(1);
}

/** Métrique du classement hebdomadaire : « Distance des sorties de course de cette semaine ». */
export function weeklyMetricLabel(sport: SportType): string {
  return `Distance des sorties de ${teamSportNoun(sport)} de cette semaine`;
}

export function teamRoleLabel(role: TeamRole): string {
  return role === "captain" ? "Capitaine" : "Membre";
}

/** « Niveau 8 », sans coupure de ligne entre le mot et le nombre. */
export function formatTeamLevel(level: number): string {
  return `Niveau${NBSP}${formatMetricNumber(level)}`;
}

/** Nombre avec son nom, au singulier pour 0 et 1 : « 1 membre », « 7 membres ». */
function formatCount(count: number, singular: string, plural: string): string {
  return `${formatMetricNumber(count)}${NBSP}${count > 1 ? plural : singular}`;
}

export function formatMemberCount(count: number): string {
  return formatCount(count, "membre", "membres");
}

export function formatOutingCount(count: number): string {
  return formatCount(count, "sortie", "sorties");
}

/** Points d'équipe gagnés en duel (#199) : « 1 point d’équipe », « 1 234 points d’équipe ». */
export function formatTeamPoints(count: number): string {
  return formatCount(count, "point d’équipe", "points d’équipe");
}

/** Place au classement général : « 1re place », « 3e place ». */
export function formatTeamRank(rank: number): string {
  return `${formatMetricNumber(rank)}${rank === 1 ? "re" : "e"}${NBSP}place`;
}

/** Bilan des duels clos : « 2 victoires, 1 nul, 0 défaite ». */
export function formatDuelRecord(
  wins: number,
  draws: number,
  losses: number,
): string {
  return [
    formatCount(wins, "victoire", "victoires"),
    formatCount(draws, "nul", "nuls"),
    formatCount(losses, "défaite", "défaites"),
  ].join(", ");
}

const dayFormat = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
});

const timeFormat = new Intl.DateTimeFormat("fr-FR", {
  hour: "2-digit",
  minute: "2-digit",
});

/** Instant en heure locale : « lundi 7 décembre à 01:00 ». */
export function formatTeamMoment(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "date inconnue";

  return `${dayFormat.format(date)} à ${timeFormat.format(date)}`;
}

/**
 * Semaine du classement hebdomadaire en heure locale, fin exclue :
 * « Du lundi 30 novembre à 01:00 au lundi 7 décembre à 01:00 ».
 */
export function formatTeamWeek(week: { start: string; end: string }): string {
  return `Du ${formatTeamMoment(week.start)} au ${formatTeamMoment(week.end)}`;
}

/** Profil d'un coéquipier : son bouton de retour ramène à l'onglet Équipes. */
export function teammateProfilePath(playerId: string): string {
  return `/amis/${encodeURIComponent(playerId)}?retour=equipe`;
}
