import type { ActivityType } from './activity.js';

/** Délai glissant, indépendant pour le nom et la photo d'une équipe. */
export const TEAM_PROFILE_CHANGE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

/** Chemin versionné de la photo publique d'une équipe ; `null` sans photo. */
export function teamAvatarPath(teamId: string, updatedAt: Date | null): string | null {
  return updatedAt ? `/api/teams/${teamId}/avatar?v=${updatedAt.getTime()}` : null;
}

/**
 * Équipes (#150). Un joueur appartient à une seule équipe à la fois. Une équipe n'est jamais
 * supprimée : au départ de son dernier membre, elle est fermée (`closedAt`) et garde son nom
 * pour les duels qu'elle a joués.
 */

/** Rôle dans une équipe : exactement un capitaine tant qu'elle a des membres. */
export const TEAM_ROLES = ['captain', 'member'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

/** Longueur d'un nom d'équipe après `trim`, comptée comme `char_length` de PostgreSQL. */
export const TEAM_NAME_MIN_LENGTH = 3;
export const TEAM_NAME_MAX_LENGTH = 40;

/** Membres non sanctionnés au plus : un compte banni ou suspendu ne prend pas de place. */
export const TEAM_MAX_MEMBERS = 20;
/** Invitations en attente au plus par équipe. */
export const TEAM_MAX_PENDING_INVITATIONS = 20;
/** Invitations reçues renvoyées au plus, les plus récentes. */
export const TEAM_RECEIVED_INVITATIONS_LIMIT = 50;

/** Recherche d'équipes adverses : longueur de la recherche après `trim`, résultats au plus. */
export const TEAM_SEARCH_MIN_LENGTH = 2;
export const TEAM_SEARCH_MAX_LENGTH = 40;
export const TEAM_SEARCH_LIMIT = 10;

/** Classement général des équipes (#199) : lignes au plus, et valeur par défaut. */
export const TEAM_RANKING_MAX_LIMIT = 50;

/** États d'une invitation : seule `pending` attend une réponse. */
export const TEAM_INVITATION_STATUSES = ['pending', 'accepted', 'declined', 'cancelled'] as const;
export type TeamInvitationStatus = (typeof TEAM_INVITATION_STATUSES)[number];

export interface Team {
  id: string;
  name: string;
  createdAt: Date;
  /** Dernière modification réelle du nom ; `null` avant le premier changement. */
  nameChangedAt: Date | null;
  /** Dernière mutation photo, même après retrait ; `null` avant le premier changement. */
  avatarChangedAt: Date | null;
  /** Version de la photo disponible ; `null` sans photo. */
  avatarUpdatedAt: Date | null;
  /** Date de fermeture (départ du dernier membre) ; `null` tant que l'équipe est ouverte. */
  closedAt: Date | null;
}

/** Semaine d'équipe : du lundi 00:00 UTC inclus au lundi suivant 00:00 UTC exclu. */
export interface TeamWeek {
  start: Date;
  end: Date;
}

/**
 * Sport de la semaine en cours et changement programmé. Le capitaine choisit le sport de la
 * semaine suivante : `next.startsAt` est toujours un lundi 00:00 UTC.
 */
export interface TeamSportSchedule {
  current: ActivityType;
  next: { sport: ActivityType; startsAt: Date } | null;
}

/** Caractères de contrôle (catégorie Unicode Cc) : retour à la ligne, tabulation, NUL… */
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * Nom d'équipe déjà passé par `trim()` : 3 à 40 caractères comptés en points de code, comme
 * `char_length` dans la contrainte de la table `teams` (une émoticône compte pour un), et
 * aucun caractère de contrôle. Un nom entouré d'espaces est refusé : le normaliser d'abord.
 */
export function isValidTeamName(name: string): boolean {
  if (name !== name.trim() || CONTROL_CHARACTER.test(name)) return false;
  const length = [...name].length;
  return length >= TEAM_NAME_MIN_LENGTH && length <= TEAM_NAME_MAX_LENGTH;
}

/** Nom saisi débarrassé de ses espaces de début et de fin, ou `null` s'il reste invalide. */
export function normalizeTeamName(raw: string): string | null {
  const name = raw.trim();
  return isValidTeamName(name) ? name : null;
}
