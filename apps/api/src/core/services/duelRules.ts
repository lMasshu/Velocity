import { createHash } from 'node:crypto';
import type { Activity } from '../entities/activity.js';
import type {
  Duel,
  DuelOutcome,
  DuelParticipant,
  DuelSchedule,
  DuelSide,
  DuelViewStatus,
} from '../entities/duel.js';

/**
 * Règles pures des duels (#150) : délais, bornes, statut présenté, issue et sorties qui
 * comptent. Toutes les durées sont des millisecondes ajoutées à un instant : jamais
 * `interval '7 days'` en SQL, qui suit le fuseau de la session et décale d'une heure autour
 * d'un changement d'heure. Une seule horloge : `at` vient de Node, comme le `created_at` des
 * sorties (`ActivityService`), jamais `now()` de PostgreSQL.
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Délai de réponse du capitaine défié, compté depuis la proposition. */
export const DUEL_PROPOSAL_MS = 48 * HOUR_MS;
/** Délai de sélection et de confirmation, compté depuis l'acceptation. */
export const DUEL_PREPARATION_MS = 72 * HOUR_MS;
/** Durée de la compétition, comptée depuis le départ. */
export const DUEL_COMPETITION_MS = 7 * DAY_MS;
/** Délai d'envoi, après la compétition, des sorties réalisées pendant celle-ci. */
export const DUEL_SYNC_MS = 24 * HOUR_MS;
/**
 * Marge entre la fin de la synchronisation et la clôture. Le `created_at` d'une sortie est
 * posé par Node avant son commit : une sortie reçue juste avant la limite a le temps d'être
 * commitée avant que la clôture lise les sorties.
 */
export const DUEL_CLOSING_DELAY_MS = MINUTE_MS;
/** Période de la minuterie qui lance `settle`, et nombre de duels réglés par lot. */
export const DUEL_SETTLE_INTERVAL_MS = MINUTE_MS;
export const DUEL_SETTLE_BATCH_SIZE = 20;

/** Statuts présentés d'un duel ouvert ; les autres sont terminés. */
export const OPEN_DUEL_VIEW_STATUSES: readonly DuelViewStatus[] = [
  'proposed',
  'preparing',
  'active',
  'syncing',
];

const after = (at: Date, ms: number) => new Date(at.getTime() + ms);

/** `pendingUntil` d'une proposition faite à `at`. */
export function proposalDeadline(at: Date): Date {
  return after(at, DUEL_PROPOSAL_MS);
}

/** `pendingUntil` d'un duel accepté à `at`. */
export function preparationDeadline(at: Date): Date {
  return after(at, DUEL_PREPARATION_MS);
}

/**
 * Bornes d'un duel qui démarre à `startsAt` (dernière confirmation) : 7 jours de compétition
 * puis 24 h de synchronisation, soit exactement 168 h et 24 h. Un départ le samedi à 10 h,
 * heure de Paris, juste avant le passage à l'heure d'été, finit donc le samedi suivant à 11 h.
 */
export function duelSchedule(startsAt: Date): DuelSchedule {
  const competitionEndsAt = after(startsAt, DUEL_COMPETITION_MS);
  return { startsAt, competitionEndsAt, syncEndsAt: after(competitionEndsAt, DUEL_SYNC_MS) };
}

/** Instant à partir duquel `settle` clôt le duel : une minute après la synchronisation. */
export function duelClosesAt(schedule: Pick<DuelSchedule, 'syncEndsAt'>): Date {
  return after(schedule.syncEndsAt, DUEL_CLOSING_DELAY_MS);
}

/**
 * Limite passée à la requête de clôture : un duel `active` se clôt si `sync_ends_at <= cutoff`,
 * ce qui équivaut à `duelClosesAt(schedule) <= at`.
 */
export function duelClosingCutoff(at: Date): Date {
  return after(at, -DUEL_CLOSING_DELAY_MS);
}

/** Statut et date de fin présentés à `at`. */
export interface DuelState {
  status: DuelViewStatus;
  finishedAt: Date | null;
}

/**
 * Statut présenté à `at`, sans écriture à l'échéance (comme `settling` des défis collectifs) :
 * - `proposed` ou `preparing` à partir de `pendingUntil` : `cancelled`, terminé à
 *   `pendingUntil`, exactement ce que `settle` enregistrera ;
 * - `active` à partir de la fin de la compétition : `syncing` (« Synchronisation en cours »),
 *   jusqu'à ce que `settle` le clôture ;
 * - sinon le statut enregistré.
 */
export function deriveDuelState(
  duel: Pick<Duel, 'status' | 'pendingUntil' | 'schedule' | 'finishedAt'>,
  at: Date,
): DuelState {
  switch (duel.status) {
    case 'proposed':
    case 'preparing':
      return at.getTime() >= duel.pendingUntil.getTime()
        ? { status: 'cancelled', finishedAt: duel.pendingUntil }
        : { status: duel.status, finishedAt: null };
    case 'active': {
      const competitionOver =
        duel.schedule !== null && at.getTime() >= duel.schedule.competitionEndsAt.getTime();
      return { status: competitionOver ? 'syncing' : 'active', finishedAt: null };
    }
    case 'closed':
    case 'declined':
    case 'cancelled':
      return { status: duel.status, finishedAt: duel.finishedAt };
  }
}

/** Un duel ouvert à `at` : en attente de réponse, en préparation, en cours ou en synchronisation. */
export function isOpenDuelStatus(status: DuelViewStatus): boolean {
  return OPEN_DUEL_VIEW_STATUSES.includes(status);
}

/**
 * Duel que `settle(at)` doit régler : réponse ou confirmations hors délai (annulation), ou
 * synchronisation finie depuis la marge de clôture. Sert à la clôture paresseuse à la lecture.
 */
export function isDuelDue(duel: Pick<Duel, 'status' | 'pendingUntil' | 'schedule'>, at: Date): boolean {
  switch (duel.status) {
    case 'proposed':
    case 'preparing':
      return at.getTime() >= duel.pendingUntil.getTime();
    case 'active':
      return duel.schedule !== null && at.getTime() >= duelClosesAt(duel.schedule).getTime();
    case 'closed':
    case 'declined':
    case 'cancelled':
      return false;
  }
}

/**
 * Issue d'un duel : égalité si les totaux sont égaux au mètre près (0 contre 0 compris),
 * sinon le plus grand total gagne. Les totaux sont des sommes de distances entières.
 */
export function duelOutcome(challengerMeters: number, challengedMeters: number): DuelOutcome {
  const challenger = Math.round(challengerMeters);
  const challenged = Math.round(challengedMeters);
  if (challenger === challenged) return 'draw';
  return challenger > challenged ? 'challenger' : 'challenged';
}

/** Équipe gagnante d'un duel clos ; `null` en cas d'égalité ou avant la clôture. */
export function duelWinnerTeamId(
  duel: Pick<Duel, 'challengerTeamId' | 'challengedTeamId' | 'result'>,
): string | null {
  switch (duel.result?.outcome) {
    case 'challenger':
      return duel.challengerTeamId;
    case 'challenged':
      return duel.challengedTeamId;
    default:
      return null;
  }
}

export function opposingSide(side: DuelSide): DuelSide {
  return side === 'challenger' ? 'challenged' : 'challenger';
}

/**
 * Distance d'une sortie telle que PostgreSQL la garde : `activities.distance_meters` est un
 * INTEGER et `PgActivityRepository` y écrit `Math.round(distanceMeters)`. Le dépôt en mémoire,
 * qui garde la valeur reçue, arrondit chaque sortie avant de sommer : les deux dépôts donnent
 * les mêmes totaux au mètre près (1 000,5 m + 1 000,5 m font 2 002 m, pas 2 001 m).
 */
export function storedDistanceMeters(distanceMeters: number): number {
  return Math.round(distanceMeters);
}

/**
 * Ce qu'un duel lit d'une sortie : jamais de tracé ni d'enregistrement. `isSimulated` est
 * `isSimulatedRecording(recording)`, la colonne `activities.is_simulated` en PostgreSQL.
 */
export type DuelActivity = Pick<
  Activity,
  'playerId' | 'activityType' | 'startedAt' | 'createdAt' | 'distanceMeters'
> & { isSimulated: boolean };

/**
 * Une sortie compte pour le duel si et seulement si :
 * 1. son joueur figure dans la liste du duel avec une confirmation (jamais d'après l'équipe
 *    actuelle du joueur) ;
 * 2. elle est du sport du duel ;
 * 3. elle a commencé dans `[startsAt, competitionEndsAt[` (heure de réalisation) ;
 * 4. l'API l'a reçue avant `syncEndsAt` (`createdAt`, heure de réception) ;
 * 5. elle ne vient pas du simulateur GPS (`isSimulated`, #199).
 * Miroir exact de la constante SQL partagée par la lecture et la clôture (`d` duels,
 * `p` duel_participants, `a` activities) :
 * `a.player_id = p.player_id AND p.duel_id = d.id AND p.confirmed_at IS NOT NULL
 *  AND a.activity_type = d.sport AND a.started_at >= d.starts_at
 *  AND a.started_at < d.competition_ends_at AND a.created_at < d.sync_ends_at
 *  AND NOT a.is_simulated`.
 * Un duel sans bornes (pas encore démarré) ne compte aucune sortie.
 */
export function isDuelEligible(
  activity: Pick<DuelActivity, 'playerId' | 'activityType' | 'startedAt' | 'createdAt' | 'isSimulated'>,
  duel: Pick<Duel, 'sport' | 'schedule'>,
  participants: readonly Pick<DuelParticipant, 'playerId' | 'confirmedAt'>[],
): boolean {
  const { schedule } = duel;
  if (schedule === null || activity.isSimulated) return false;
  const participant = participants.find((candidate) => candidate.playerId === activity.playerId);
  if (!participant || participant.confirmedAt === null) return false;
  if (activity.activityType !== duel.sport) return false;
  const startedAt = activity.startedAt.getTime();
  if (startedAt < schedule.startsAt.getTime()) return false;
  if (startedAt >= schedule.competitionEndsAt.getTime()) return false;
  return activity.createdAt.getTime() < schedule.syncEndsAt.getTime();
}

/** Score d'un duel calculé depuis les sorties : par participant confirmé, puis par côté. */
export interface DuelScore {
  /** Contribution de chaque participant confirmé, 0 sans sortie éligible. */
  contributions: Map<string, number>;
  totals: Record<DuelSide, number>;
}

/**
 * Score à la lecture (duel `active`) ou à la clôture : somme des distances arrondies
 * (`storedDistanceMeters`) des sorties éligibles (`isDuelEligible`). `activities` doit contenir
 * chaque sortie une seule fois : la clé primaire de `activities` (le `clientActivityId`) fait
 * qu'un envoi rejoué ne crée jamais de seconde sortie.
 */
export function scoreDuel(
  duel: Pick<Duel, 'sport' | 'schedule'>,
  participants: readonly Pick<DuelParticipant, 'playerId' | 'side' | 'confirmedAt'>[],
  activities: readonly DuelActivity[],
): DuelScore {
  const sideOf = new Map<string, DuelSide>();
  const contributions = new Map<string, number>();
  for (const participant of participants) {
    if (participant.confirmedAt === null) continue;
    sideOf.set(participant.playerId, participant.side);
    contributions.set(participant.playerId, 0);
  }

  const totals: Record<DuelSide, number> = { challenger: 0, challenged: 0 };
  for (const activity of activities) {
    const side = sideOf.get(activity.playerId);
    if (side === undefined || !isDuelEligible(activity, duel, participants)) continue;
    const meters = storedDistanceMeters(activity.distanceMeters);
    contributions.set(activity.playerId, (contributions.get(activity.playerId) ?? 0) + meters);
    totals[side] += meters;
  }
  return { contributions, totals };
}

/**
 * Alias d'un participant adverse au compte privé : « user- » et 10 chiffres hexadécimaux tirés du
 * duel et du joueur. Stable dans un duel, différent d'un duel à l'autre : on ne peut pas suivre
 * le même compte privé de duel en duel.
 */
export function duelParticipantAlias(duelId: string, playerId: string): string {
  const digest = createHash('sha256').update(`${duelId}:${playerId}`).digest('hex');
  return `user-${digest.slice(0, 10)}`;
}
