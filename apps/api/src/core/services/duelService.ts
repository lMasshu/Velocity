import type { ActivityType } from '../entities/activity.js';
import { DUEL_LIST_FINISHED_LIMIT, DUEL_LIST_OPEN_LIMIT } from '../entities/duel.js';
import type {
  DuelAnswerRefusal,
  DuelCancelRefusal,
  DuelConfirmationRefusal,
  DuelDetailReading,
  DuelProposalRefusal,
  DuelReading,
  DuelSelectionRefusal,
  DuelSettlement,
  IDuelRepository,
} from '../ports/duelRepository.js';
import type { IModerationRepository } from '../ports/moderationRepository.js';
import type { GameNotification, INotificationRepository } from '../ports/notificationRepository.js';
import {
  DUEL_SETTLE_BATCH_SIZE,
  deriveDuelState,
  duelSchedule,
  isDuelDue,
  isOpenDuelStatus,
  preparationDeadline,
  proposalDeadline,
  type DuelState,
} from './duelRules.js';

/**
 * Refus métier d'une action de duel. La route le traduit en réponse HTTP (statut, code et
 * message du contrat, docs/api-reference.md, « Équipes et duels »).
 */
export type DuelRefusal =
  | DuelProposalRefusal
  | DuelAnswerRefusal
  | DuelSelectionRefusal
  | DuelConfirmationRefusal
  | DuelCancelRefusal;

export class DuelActionError extends Error {
  constructor(readonly refusal: DuelRefusal) {
    super(`Action de duel refusée : ${refusal}`);
    this.name = 'DuelActionError';
  }
}

/** Duel lu, avec le statut présenté à l'instant de la réponse (`deriveDuelState`). */
export interface DuelView extends DuelReading {
  state: DuelState;
}

/** Détail d'un duel : la lecture, la sélection du côté du lecteur et le statut présenté. */
export interface DuelDetailView extends DuelDetailReading {
  state: DuelState;
}

/** Proposition d'un capitaine (corps de `POST /api/duels`, déjà validé par la route). */
export interface DuelProposalRequest {
  opponentTeamId: string;
  sport: ActivityType;
  participantCount: number;
}

export interface DuelServiceOptions {
  /** Horloge : heure des écritures, statut présenté et échéances. `new Date()` par défaut. */
  now?: () => Date;
  /** Une notification perdue ne fait jamais échouer l'action qui la déclenche. */
  onNotificationError?: (error: unknown) => void;
}

/**
 * Lots au plus par passage du règlement : au-delà, la minuterie suivante reprend. Évite qu'un
 * dépôt qui renverrait toujours un lot plein bloque le passage.
 */
export const DUEL_SETTLE_MAX_BATCHES = 50;

/**
 * Règle les duels échus à `at` (démarrage de l'API, minuterie de `DUEL_SETTLE_INTERVAL_MS`) :
 * relance `settle` tant qu'un lot est plein, `DUEL_SETTLE_MAX_BATCHES` fois au plus.
 */
export async function settleDueDuels(
  duels: Pick<IDuelRepository, 'settle'>,
  at: Date,
): Promise<DuelSettlement> {
  const settled: DuelSettlement = { cancelledIds: [], closedIds: [] };
  for (let batch = 0; batch < DUEL_SETTLE_MAX_BATCHES; batch += 1) {
    const { cancelledIds, closedIds } = await duels.settle(at);
    settled.cancelledIds.push(...cancelledIds);
    settled.closedIds.push(...closedIds);

    const fullBatch =
      cancelledIds.length >= DUEL_SETTLE_BATCH_SIZE || closedIds.length >= DUEL_SETTLE_BATCH_SIZE;
    if (!fullBatch) break;
  }
  return settled;
}

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Du plus récent au plus ancien : `createdAt`, puis identifiant (ordre de `GET /api/duels`). */
const newestFirst = (a: DuelView, b: DuelView) =>
  b.duel.createdAt.getTime() - a.duel.createdAt.getTime() || compareIds(b.duel.id, a.duel.id);

/**
 * Duels entre deux équipes (#150). Le joueur est toujours celui du jeton : la confirmation
 * n'agit que sur lui, et seul un capitaine propose, répond, sélectionne ou annule. Les
 * contrôles d'accès, de rôle et de statut se font dans le dépôt, sous les verrous des deux
 * équipes puis du duel, dans l'ordre des erreurs du contrat.
 *
 * Statut présenté : `deriveDuelState` à l'heure de la réponse. Un duel échu est réglé à sa
 * lecture (`settle(at, [id])`) puis relu ; la liste le range parmi les terminés sans le régler.
 */
export class DuelService {
  private readonly now: () => Date;
  private readonly onNotificationError: (error: unknown) => void;

  constructor(
    private readonly duels: IDuelRepository,
    private readonly moderation: Pick<IModerationRepository, 'hiddenPlayerIds'>,
    private readonly notifications: Pick<INotificationRepository, 'addGameEvent'>,
    options: DuelServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.onNotificationError =
      options.onNotificationError ??
      ((error) => console.error('Notification de duel non enregistrée', error));
  }

  /**
   * Duels de l'équipe actuelle du joueur et duels dont il est participant : les ouverts
   * (statut présenté), 50 au plus, puis les terminés, 20 au plus, chaque groupe du plus récent
   * au plus ancien. Un duel hors délai pas encore réglé est présenté annulé, parmi les terminés.
   */
  async list(viewerId: string): Promise<DuelView[]> {
    const at = this.now();
    const readings = await this.duels.listForViewer({
      viewerId,
      openLimit: DUEL_LIST_OPEN_LIMIT,
      finishedLimit: DUEL_LIST_FINISHED_LIMIT,
    });
    const views = readings.map((reading) => ({ ...reading, state: deriveDuelState(reading.duel, at) }));

    const open = views.filter((view) => isOpenDuelStatus(view.state.status));
    const finished = views.filter((view) => !isOpenDuelStatus(view.state.status));
    return [
      ...open.sort(newestFirst).slice(0, DUEL_LIST_OPEN_LIMIT),
      ...finished.sort(newestFirst).slice(0, DUEL_LIST_FINISHED_LIMIT),
    ];
  }

  /** Détail d'un duel ; un duel échu (hors délai ou à clore) est d'abord réglé, puis relu. */
  async detail(viewerId: string, duelId: string): Promise<DuelDetailView> {
    const at = this.now();
    const hiddenIds = await this.moderation.hiddenPlayerIds(viewerId);
    const reading = await this.duels.findForViewer({ duelId, viewerId, hiddenIds });
    if (!reading) throw new DuelActionError('not-found');
    if (!isDuelDue(reading.duel, at)) return { ...reading, state: deriveDuelState(reading.duel, at) };

    await this.duels.settle(at, [duelId]);
    return this.reread(viewerId, duelId, hiddenIds, at);
  }

  /** Proposition par le capitaine ; le capitaine défié est notifié après l'enregistrement. */
  async propose(captainId: string, request: DuelProposalRequest): Promise<DuelDetailView> {
    const at = this.now();
    const hiddenIds = await this.moderation.hiddenPlayerIds(captainId);
    const proposed = await this.duels.propose({
      captainId,
      opponentTeamId: request.opponentTeamId,
      sport: request.sport,
      participantCount: request.participantCount,
      hiddenIds,
      at,
      pendingUntil: proposalDeadline(at),
    });
    if (typeof proposed === 'string') throw new DuelActionError(proposed);

    await this.notify(proposed.challengedCaptainId, proposed.duelId, {
      type: 'duel_received',
      data: { duelId: proposed.duelId, teamName: proposed.challengerTeamName },
    });
    return this.reread(captainId, proposed.duelId, hiddenIds, at);
  }

  /** Acceptation (préparation de 72 h) ou refus, par le capitaine actuel de l'équipe défiée. */
  async answer(captainId: string, duelId: string, accept: boolean): Promise<DuelDetailView> {
    const at = this.now();
    const hiddenIds = await this.moderation.hiddenPlayerIds(captainId);
    const answered = await this.duels.answer({
      captainId,
      duelId,
      accept,
      hiddenIds,
      at,
      pendingUntil: preparationDeadline(at),
    });
    if (answered !== 'accepted' && answered !== 'declined') throw new DuelActionError(answered);

    return this.reread(captainId, duelId, hiddenIds, at);
  }

  /**
   * Remplace la sélection du côté du capitaine. Chaque joueur ajouté, sauf le capitaine
   * lui-même, est notifié après l'enregistrement : il doit encore confirmer.
   */
  async replaceSelection(
    captainId: string,
    duelId: string,
    playerIds: readonly string[],
  ): Promise<DuelDetailView> {
    const at = this.now();
    const hiddenIds = await this.moderation.hiddenPlayerIds(captainId);
    const change = await this.duels.replaceSelection({ captainId, duelId, playerIds, hiddenIds, at });
    if (typeof change === 'string') throw new DuelActionError(change);

    for (const playerId of change.addedPlayerIds) {
      if (playerId === captainId) continue;
      await this.notify(playerId, duelId, {
        type: 'duel_selected',
        data: { duelId, teamName: change.opponentTeamName },
      });
    }
    return this.reread(captainId, duelId, hiddenIds, at);
  }

  /**
   * Confirmation personnelle : `playerId` est toujours le joueur authentifié. Le duel démarre
   * dans la même transaction si chaque côté compte alors `participantCount` confirmations.
   */
  async confirm(playerId: string, duelId: string): Promise<DuelDetailView> {
    const at = this.now();
    const confirmed = await this.duels.confirm({ playerId, duelId, at, schedule: duelSchedule(at) });
    if (confirmed !== 'confirmed' && confirmed !== 'started') throw new DuelActionError(confirmed);

    return this.reread(playerId, duelId, await this.moderation.hiddenPlayerIds(playerId), at);
  }

  /** Retire la confirmation du joueur authentifié avant le départ ; sans effet si elle manque. */
  async withdrawConfirmation(playerId: string, duelId: string): Promise<DuelDetailView> {
    const at = this.now();
    const withdrawn = await this.duels.withdrawConfirmation({ playerId, duelId, at });
    if (withdrawn !== 'withdrawn') throw new DuelActionError(withdrawn);

    return this.reread(playerId, duelId, await this.moderation.hiddenPlayerIds(playerId), at);
  }

  /** Annulation avant le départ, par le capitaine actuel de l'une des deux équipes. */
  async cancel(captainId: string, duelId: string): Promise<DuelDetailView> {
    const at = this.now();
    const cancelled = await this.duels.cancel({ captainId, duelId, at });
    if (cancelled !== 'cancelled') throw new DuelActionError(cancelled);

    return this.reread(captainId, duelId, await this.moderation.hiddenPlayerIds(captainId), at);
  }

  /** Relecture après une écriture ou un règlement : l'accès a pu disparaître entre-temps. */
  private async reread(
    viewerId: string,
    duelId: string,
    hiddenIds: readonly string[],
    at: Date,
  ): Promise<DuelDetailView> {
    const reading = await this.duels.findForViewer({ duelId, viewerId, hiddenIds });
    if (!reading) throw new DuelActionError('not-found');
    return { ...reading, state: deriveDuelState(reading.duel, at) };
  }

  /** Notification après l'enregistrement, au mieux : un échec est journalisé, jamais renvoyé. */
  private async notify(
    recipientId: string,
    duelId: string,
    notification: GameNotification,
  ): Promise<void> {
    try {
      await this.notifications.addGameEvent(recipientId, notification, duelId);
    } catch (error) {
      this.onNotificationError(error);
    }
  }
}
