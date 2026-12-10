import type { ActivityType } from './activity.js';
import { TEAM_MAX_MEMBERS } from './team.js';

/**
 * Duels entre deux équipes (#150). Le score se calcule à la lecture depuis les sorties
 * confirmées des participants, puis se fige à la clôture (voir `services/duelRules.ts`).
 */

/**
 * Statut enregistré. « Accepté » se confond avec `preparing` : la sélection et les
 * confirmations se font dans la même phase, `answeredAt` garde l'heure de l'acceptation.
 */
export const DUEL_STATUSES = ['proposed', 'preparing', 'active', 'closed', 'declined', 'cancelled'] as const;
export type DuelStatus = (typeof DUEL_STATUSES)[number];

/**
 * Statut présenté au lecteur, dérivé à la lecture (`deriveDuelState`) : `syncing`
 * (« Synchronisation en cours ») est un duel `active` dont la compétition est finie, et une
 * proposition ou une préparation hors délai est présentée `cancelled` avant même d'être réglée.
 */
export const DUEL_VIEW_STATUSES = [
  'proposed',
  'preparing',
  'active',
  'syncing',
  'closed',
  'declined',
  'cancelled',
] as const;
export type DuelViewStatus = (typeof DUEL_VIEW_STATUSES)[number];

/** Côté d'une équipe ou d'un participant : celle qui défie, celle qui est défiée. */
export const DUEL_SIDES = ['challenger', 'challenged'] as const;
export type DuelSide = (typeof DUEL_SIDES)[number];

/** Issue d'un duel clos : le côté gagnant, ou l'égalité. */
export const DUEL_OUTCOMES = ['challenger', 'challenged', 'draw'] as const;
export type DuelOutcome = (typeof DUEL_OUTCOMES)[number];

/** Participants par équipe : de 1 à la taille maximale d'une équipe. */
export const DUEL_MIN_PARTICIPANTS = 1;
export const DUEL_MAX_PARTICIPANTS = TEAM_MAX_MEMBERS;

/** Liste des duels : les ouverts, puis les derniers terminés. */
export const DUEL_LIST_OPEN_LIMIT = 50;
export const DUEL_LIST_FINISHED_LIMIT = 20;

/** Bornes fixées au départ (`duelSchedule`) ; présentes ensemble, à partir de `active`. */
export interface DuelSchedule {
  startsAt: Date;
  /** Fin de la compétition (exclue) : une sortie compte si elle commence avant. */
  competitionEndsAt: Date;
  /** Fin de la synchronisation (exclue) : une sortie compte si l'API l'a reçue avant. */
  syncEndsAt: Date;
}

/** Résultat figé par la clôture ; présent seulement pour un duel `closed`. */
export interface DuelResult {
  challengerDistanceMeters: number;
  challengedDistanceMeters: number;
  outcome: DuelOutcome;
  /**
   * Points d'équipe gagnés de chaque côté (#199, `duelPoints`) ; `null` pour un duel démarré
   * avant leur mise en place, qui n'en rapporte aucun.
   */
  points: DuelPoints | null;
}

/** Points d'équipe de chaque côté, figés à la clôture d'un duel. */
export type DuelPoints = Record<DuelSide, number>;

export interface Duel {
  id: string;
  challengerTeamId: string;
  challengedTeamId: string;
  sport: ActivityType;
  /** Participants confirmés exigés de chaque côté pour démarrer. */
  participantCount: number;
  status: DuelStatus;
  createdAt: Date;
  /** Date limite de la réponse (`proposed`), puis des confirmations (`preparing`). */
  pendingUntil: Date;
  answeredAt: Date | null;
  schedule: DuelSchedule | null;
  /** Clôture, refus ou annulation ; `null` pour un duel ouvert. */
  finishedAt: Date | null;
  result: DuelResult | null;
  /**
   * Le duel rapporte des points d'équipe à sa clôture : vrai pour tout duel démarré après la
   * mise en place des points (#199), faux pour les plus anciens.
   */
  awardsPoints: boolean;
}

/**
 * Joueur sélectionné par son capitaine. Au départ, la liste est figée : elle ne contient plus
 * que des participants confirmés, qui restent de leur côté même s'ils changent d'équipe.
 */
export interface DuelParticipant {
  duelId: string;
  playerId: string;
  side: DuelSide;
  selectedAt: Date;
  /** Confirmation personnelle ; `null` tant que le joueur n'a pas confirmé. */
  confirmedAt: Date | null;
  /** Contribution figée à la clôture ; `null` avant. */
  distanceMeters: number | null;
}
