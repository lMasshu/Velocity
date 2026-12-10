import { randomUUID } from 'node:crypto';
import { isSimulatedRecording } from '../../../core/entities/activityRecording.js';
import { DUEL_SIDES, type Duel, type DuelParticipant, type DuelSide, type DuelStatus } from '../../../core/entities/duel.js';
import { activeAccountRestriction, toPublicPlayer, type Player } from '../../../core/entities/player.js';
import { teamAvatarPath, type TeamRole } from '../../../core/entities/team.js';
import type {
  DuelAnswer,
  DuelTeam,
  DuelAnswerRefusal,
  DuelCancelRefusal,
  DuelCaptainRequest,
  DuelConfirmation,
  DuelConfirmationRefusal,
  DuelDetailReading,
  DuelDistances,
  DuelLineupEntry,
  DuelPlayerRequest,
  DuelProposal,
  DuelProposalRefusal,
  DuelReading,
  DuelSelection,
  DuelSelectionChange,
  DuelSelectionRefusal,
  DuelSettlement,
  DuelSideCounts,
  IDuelRepository,
  ProposedDuel,
} from '../../../core/ports/duelRepository.js';
import type { IModerationRepository } from '../../../core/ports/moderationRepository.js';
import type { INotificationRepository } from '../../../core/ports/notificationRepository.js';
import {
  DUEL_SETTLE_BATCH_SIZE,
  deriveDuelState,
  duelClosingCutoff,
  duelOutcome,
  opposingSide,
  scoreDuel,
  type DuelActivity,
} from '../../../core/services/duelRules.js';
import { duelPoints } from '../../../core/services/duelPoints.js';
import type { InMemoryActivityRepository } from './inMemoryActivityRepo.js';
import type { InMemoryPlayerRepository } from './inMemoryPlayerRepo.js';
import type { InMemoryTeamPoints, InMemoryTeamRepository } from './inMemoryTeamRepo.js';

/** Statuts enregistrés d'un duel ouvert : un seul par équipe (#199). */
const OPEN_STATUSES: readonly DuelStatus[] = ['proposed', 'preparing', 'active'];

/** Joueur qui agit sur un duel ou le lit : son équipe actuelle et sa participation. */
interface Actor {
  /** Côté de son équipe actuelle, s'il est membre de l'une des deux équipes. */
  memberSide: DuelSide | null;
  /** Rôle dans cette équipe ; `null` s'il n'est membre d'aucune des deux. */
  role: TeamRole | null;
  /** Sa ligne de sélection (l'objet stocké, modifiable dans une écriture). */
  participant: DuelParticipant | null;
  /** Côté de sa participation s'il en a une, sinon celui de son équipe. */
  viewerSide: DuelSide;
}

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Du plus récent au plus ancien (`created_at DESC, id DESC`). */
const newestFirst = (a: DuelReading, b: DuelReading) =>
  b.duel.createdAt.getTime() - a.duel.createdAt.getTime() || compareIds(b.duel.id, a.duel.id);

/** Pseudo sans tenir compte de la casse, puis identifiant (`lower(username), id` en SQL). */
const byUsername = (a: DuelLineupEntry, b: DuelLineupEntry) =>
  a.player.username.toLowerCase().localeCompare(b.player.username.toLowerCase()) ||
  compareIds(a.player.id, b.player.id);

const copyDuel = (duel: Duel): Duel => ({
  ...duel,
  createdAt: new Date(duel.createdAt),
  pendingUntil: new Date(duel.pendingUntil),
  answeredAt: duel.answeredAt && new Date(duel.answeredAt),
  schedule: duel.schedule && {
    startsAt: new Date(duel.schedule.startsAt),
    competitionEndsAt: new Date(duel.schedule.competitionEndsAt),
    syncEndsAt: new Date(duel.schedule.syncEndsAt),
  },
  finishedAt: duel.finishedAt && new Date(duel.finishedAt),
  result: duel.result && { ...duel.result, points: duel.result.points && { ...duel.result.points } },
});

const copyParticipant = (participant: DuelParticipant): DuelParticipant => ({
  ...participant,
  selectedAt: new Date(participant.selectedAt),
  confirmedAt: participant.confirmedAt && new Date(participant.confirmedAt),
});

const teamIdOf = (duel: Duel, side: DuelSide) =>
  side === 'challenger' ? duel.challengerTeamId : duel.challengedTeamId;

const involves = (duel: Duel, teamId: string) =>
  duel.challengerTeamId === teamId || duel.challengedTeamId === teamId;

/** Préparé, en cours, ou proposé par l'équipe : une proposition reçue n'engage pas (#199). */
const engagesTeam = (duel: Duel, teamId: string) =>
  involves(duel, teamId) &&
  (duel.status === 'preparing' ||
    duel.status === 'active' ||
    (duel.status === 'proposed' && duel.challengerTeamId === teamId));

/**
 * Duels en mémoire (tests et développement sans PostgreSQL), mêmes règles que
 * `PgDuelRepository`. Les écritures passent par la file du dépôt des équipes en mémoire
 * (`exclusive`), comme les transactions sous les verrous des deux équipes : chaque écriture
 * fait toutes ses lectures asynchrones avant de modifier quoi que ce soit, pour qu'une lecture
 * concurrente ne voie jamais un état à moitié écrit. Les départs, retraits et fermetures
 * d'équipe appellent les crochets branchés par le constructeur, dans leur propre écriture.
 *
 * Score : `scoreDuel` sur les sorties du dépôt mémoire, chacune arrondie au mètre comme la
 * colonne INTEGER de PostgreSQL (miroir de la constante SQL d'éligibilité).
 */
export class InMemoryDuelRepository implements IDuelRepository {
  private readonly duels = new Map<string, Duel>();
  /** Duel → joueur → sélection (clé primaire `(duel_id, player_id)`). */
  private readonly participants = new Map<string, Map<string, DuelParticipant>>();

  constructor(
    private readonly teams: InMemoryTeamRepository,
    private readonly players: InMemoryPlayerRepository,
    private readonly activities: InMemoryActivityRepository,
    private readonly moderation: Pick<IModerationRepository, 'hiddenPlayerIds'>,
    private readonly notifications: Pick<INotificationRepository, 'addGameEvent'>,
  ) {
    teams.useDuelHooks({
      memberLeft: (teamId, playerId) => this.releaseSelection(teamId, playerId),
      teamClosed: (teamId, at) => this.cancelNotStarted(teamId, at),
      pointsAwarded: () => this.pointsAwarded(),
      hasOpenDuel: (teamId, at) => this.hasOpenDuel(teamId, at),
    });
  }

  async findForViewer(query: {
    duelId: string;
    viewerId: string;
    hiddenIds: readonly string[];
  }): Promise<DuelDetailReading | null> {
    const duel = this.duels.get(query.duelId);
    const reading = duel && this.reading(duel, query.viewerId);
    if (!reading) return null;
    const opponentSide = reading.viewerSide === 'challenger' ? 'challenged' : 'challenger';
    return {
      ...reading,
      lineup: this.lineup(reading, query.viewerId, query.hiddenIds, reading.viewerSide),
      opponentLineup: this.lineup(reading, query.viewerId, query.hiddenIds, opponentSide),
    };
  }

  async listForViewer(query: {
    viewerId: string;
    openLimit: number;
    finishedLimit: number;
  }): Promise<DuelReading[]> {
    const readings = [...this.duels.values()]
      .flatMap((duel) => {
        const reading = this.reading(duel, query.viewerId);
        return reading ? [reading] : [];
      })
      .sort(newestFirst);
    const isOpen = (reading: DuelReading) => OPEN_STATUSES.includes(reading.duel.status);
    return [
      ...readings.filter(isOpen).slice(0, query.openLimit),
      ...readings.filter((reading) => !isOpen(reading)).slice(0, query.finishedLimit),
    ];
  }

  propose(proposal: DuelProposal): Promise<ProposedDuel | DuelProposalRefusal> {
    return this.teams.exclusive(async (): Promise<ProposedDuel | DuelProposalRefusal> => {
      const membership = this.teams.membershipOf(proposal.captainId);
      const team = membership && this.teams.teamById(membership.teamId);
      if (!membership || !team || team.closedAt !== null) return 'no-team';
      if (membership.role !== 'captain') return 'not-captain';

      const opponent = this.teams.teamById(proposal.opponentTeamId);
      if (!opponent || opponent.closedAt !== null || opponent.id === team.id) return 'opponent-not-found';
      if (await this.teamsBlocked(team.id, opponent.id)) return 'opponent-not-found';
      const challengedCaptainId = this.captainOf(opponent.id);
      if (challengedCaptainId === null) return 'opponent-not-found';

      const visible = this.visibleMemberIds(team.id, proposal.captainId, proposal.hiddenIds);
      if (visible.size < proposal.participantCount) return 'not-enough-members';

      // Un seul duel engagé par équipe (#199) : une proposition reçue n'engage pas. Duels hors
      // délai de l'une ou l'autre équipe : annulés à leur échéance, comme `settle`.
      const concerned = [...this.duels.values()].filter(
        (duel) => involves(duel, team.id) || involves(duel, opponent.id),
      );
      for (const duel of concerned) {
        if (this.isOverdue(duel, proposal.at)) this.cancelAt(duel, duel.pendingUntil);
      }
      if (concerned.some((duel) => engagesTeam(duel, team.id))) return 'team-duel-open';
      if (concerned.some((duel) => engagesTeam(duel, opponent.id))) return 'opponent-duel-open';
      // Filet de l'index `duels_open_pair_uniq` : un seul duel ouvert par paire.
      const pairOpen = concerned.some(
        (duel) => OPEN_STATUSES.includes(duel.status) && involves(duel, team.id) && involves(duel, opponent.id),
      );
      if (pairOpen) return 'team-duel-open';

      const duel: Duel = {
        id: randomUUID(),
        challengerTeamId: team.id,
        challengedTeamId: opponent.id,
        sport: proposal.sport,
        participantCount: proposal.participantCount,
        status: 'proposed',
        createdAt: new Date(proposal.at),
        pendingUntil: new Date(proposal.pendingUntil),
        answeredAt: null,
        schedule: null,
        finishedAt: null,
        result: null,
        awardsPoints: false,
      };
      this.duels.set(duel.id, duel);
      return { duelId: duel.id, challengerTeamName: team.name, challengedCaptainId };
    });
  }

  answer(answer: DuelAnswer): Promise<'accepted' | 'declined' | DuelAnswerRefusal> {
    return this.teams.exclusive(async (): Promise<'accepted' | 'declined' | DuelAnswerRefusal> => {
      const duel = this.duels.get(answer.duelId);
      const actor = duel && this.actorOf(duel, answer.captainId);
      if (!duel || !actor) return 'not-found';
      if (actor.memberSide !== 'challenged' || actor.role !== 'captain') return 'not-captain';
      if (deriveDuelState(duel, answer.at).status !== 'proposed') return 'not-proposed';

      if (!answer.accept) {
        duel.status = 'declined';
        duel.answeredAt = new Date(answer.at);
        duel.finishedAt = new Date(answer.at);
        return 'declined';
      }

      if (await this.teamsBlocked(duel.challengerTeamId, duel.challengedTeamId)) return 'opponent-not-found';
      const visible = this.visibleMemberIds(duel.challengedTeamId, answer.captainId, answer.hiddenIds);
      if (visible.size < duel.participantCount) return 'not-enough-members';

      // Une seule demande reçue acceptée à la fois (même règle que PostgreSQL).
      const busy = [...this.duels.values()].some(
        (other) =>
          other.id !== duel.id &&
          involves(other, duel.challengedTeamId) &&
          (other.status === 'active' ||
            (other.status === 'preparing' && other.pendingUntil.getTime() > answer.at.getTime())),
      );
      if (busy) return 'team-duel-open';

      duel.status = 'preparing';
      duel.answeredAt = new Date(answer.at);
      duel.pendingUntil = new Date(answer.pendingUntil);
      // Seules les propositions envoyées par l'une des deux équipes sont annulées ; les
      // demandes reçues restent en attente.
      for (const other of this.duels.values()) {
        const sentByPair =
          other.challengerTeamId === duel.challengerTeamId || other.challengerTeamId === duel.challengedTeamId;
        if (other.id !== duel.id && other.status === 'proposed' && sentByPair) {
          this.cancelAt(other, new Date(Math.min(other.pendingUntil.getTime(), answer.at.getTime())));
        }
      }
      return 'accepted';
    });
  }

  replaceSelection(selection: DuelSelection): Promise<DuelSelectionChange | DuelSelectionRefusal> {
    return this.teams.exclusive((): DuelSelectionChange | DuelSelectionRefusal => {
      const duel = this.duels.get(selection.duelId);
      const actor = duel && this.actorOf(duel, selection.captainId);
      if (!duel || !actor) return 'not-found';
      const side = actor.memberSide;
      if (side === null || actor.role !== 'captain') return 'not-captain';
      if (deriveDuelState(duel, selection.at).status !== 'preparing') return 'not-preparing';
      if (selection.playerIds.length > duel.participantCount) return 'too-many';

      const visible = this.visibleMemberIds(teamIdOf(duel, side), selection.captainId, selection.hiddenIds);
      if (selection.playerIds.some((playerId) => !visible.has(playerId))) return 'player-not-found';

      // Retirés : leur ligne disparaît avec leur confirmation ; gardés : ligne intacte.
      const selected = this.participantsOf(duel.id);
      const wanted = new Set(selection.playerIds);
      for (const participant of [...selected.values()]) {
        if (participant.side === side && !wanted.has(participant.playerId)) selected.delete(participant.playerId);
      }

      const addedPlayerIds: string[] = [];
      for (const playerId of selection.playerIds) {
        if (selected.has(playerId)) continue;
        selected.set(playerId, {
          duelId: duel.id,
          playerId,
          side,
          selectedAt: new Date(selection.at),
          confirmedAt: null,
          distanceMeters: null,
        });
        addedPlayerIds.push(playerId);
      }
      return { addedPlayerIds, opponentTeamName: this.duelTeam(teamIdOf(duel, opposingSide(side))).name };
    });
  }

  confirm(confirmation: DuelConfirmation): Promise<'confirmed' | 'started' | DuelConfirmationRefusal> {
    return this.teams.exclusive((): 'confirmed' | 'started' | DuelConfirmationRefusal => {
      const target = this.selectedPlayer(confirmation);
      if (typeof target === 'string') return target;
      const { duel, participant } = target;

      participant.confirmedAt ??= new Date(confirmation.at);
      if (!this.bothSidesConfirmed(duel)) return 'confirmed';

      duel.status = 'active';
      duel.awardsPoints = true;
      duel.schedule = {
        startsAt: new Date(confirmation.schedule.startsAt),
        competitionEndsAt: new Date(confirmation.schedule.competitionEndsAt),
        syncEndsAt: new Date(confirmation.schedule.syncEndsAt),
      };
      return 'started';
    });
  }

  withdrawConfirmation(request: DuelPlayerRequest): Promise<'withdrawn' | DuelConfirmationRefusal> {
    return this.teams.exclusive((): 'withdrawn' | DuelConfirmationRefusal => {
      const target = this.selectedPlayer(request);
      if (typeof target === 'string') return target;
      target.participant.confirmedAt = null;
      return 'withdrawn';
    });
  }

  cancel(request: DuelCaptainRequest): Promise<'cancelled' | DuelCancelRefusal> {
    return this.teams.exclusive((): 'cancelled' | DuelCancelRefusal => {
      const duel = this.duels.get(request.duelId);
      const actor = duel && this.actorOf(duel, request.captainId);
      if (!duel || !actor) return 'not-found';
      if (actor.memberSide === null || actor.role !== 'captain') return 'not-captain';
      const { status } = deriveDuelState(duel, request.at);
      if (status !== 'proposed' && status !== 'preparing') return 'not-cancellable';

      this.cancelAt(duel, request.at);
      return 'cancelled';
    });
  }

  settle(at: Date, duelIds?: readonly string[]): Promise<DuelSettlement> {
    return this.teams.exclusive(async (): Promise<DuelSettlement> => {
      const wanted = duelIds ? new Set(duelIds) : null;
      const candidates = [...this.duels.values()].filter((duel) => wanted === null || wanted.has(duel.id));
      const cutoff = duelClosingCutoff(at).getTime();

      let toCancel = candidates
        .filter((duel) => this.isOverdue(duel, at))
        .sort((a, b) => a.pendingUntil.getTime() - b.pendingUntil.getTime() || compareIds(a.id, b.id));
      let toClose = candidates
        .filter((duel) => duel.status === 'active' && duel.schedule !== null && duel.schedule.syncEndsAt.getTime() <= cutoff)
        .sort((a, b) => (a.schedule?.syncEndsAt.getTime() ?? 0) - (b.schedule?.syncEndsAt.getTime() ?? 0) || compareIds(a.id, b.id));
      if (wanted === null) {
        toCancel = toCancel.slice(0, DUEL_SETTLE_BATCH_SIZE);
        toClose = toClose.slice(0, DUEL_SETTLE_BATCH_SIZE);
      }

      // Notifications d'abord : dédoublonnées, elles peuvent être rejouées si une échoue, et
      // aucun duel n'est clos sans les siennes (en PostgreSQL : même transaction).
      for (const duel of toClose) {
        for (const participant of this.participantsOf(duel.id).values()) {
          if (participant.confirmedAt === null) continue;
          await this.notifications.addGameEvent(
            participant.playerId,
            { type: 'duel_closed', data: { duelId: duel.id } },
            duel.id,
          );
        }
      }

      for (const duel of toCancel) this.cancelAt(duel, duel.pendingUntil);
      const activities = this.duelActivities();
      for (const duel of toClose) this.close(duel, activities, at);

      return { cancelledIds: toCancel.map((duel) => duel.id), closedIds: toClose.map((duel) => duel.id) };
    });
  }

  /** Lecture d'un duel par un joueur, ou `null` s'il n'y a pas accès. */
  private reading(duel: Duel, viewerId: string): DuelReading | null {
    const actor = this.actorOf(duel, viewerId);
    if (!actor) return null;
    const participants = [...this.participantsOf(duel.id).values()];

    const counts: Record<DuelSide, DuelSideCounts> = {
      challenger: { selected: 0, confirmed: 0 },
      challenged: { selected: 0, confirmed: 0 },
    };
    for (const participant of participants) {
      counts[participant.side].selected += 1;
      if (participant.confirmedAt !== null) counts[participant.side].confirmed += 1;
    }

    return {
      duel: copyDuel(duel),
      teams: {
        challenger: this.duelTeam(duel.challengerTeamId),
        challenged: this.duelTeam(duel.challengedTeamId),
      },
      viewerSide: actor.viewerSide,
      viewerRole: actor.memberSide === actor.viewerSide ? actor.role : null,
      viewerParticipant: actor.participant && copyParticipant(actor.participant),
      counts,
      distances: this.distances(duel, participants, actor.participant),
    };
  }

  /** Calculées pendant `active`, figées après la clôture, sinon `null`. */
  private distances(
    duel: Duel,
    participants: readonly DuelParticipant[],
    viewer: DuelParticipant | null,
  ): DuelDistances | null {
    const confirmedViewer = viewer !== null && viewer.confirmedAt !== null ? viewer : null;
    if (duel.status === 'active') {
      const score = scoreDuel(duel, participants, this.duelActivities());
      return {
        challenger: score.totals.challenger,
        challenged: score.totals.challenged,
        viewer: confirmedViewer && (score.contributions.get(confirmedViewer.playerId) ?? 0),
      };
    }
    if (duel.status === 'closed' && duel.result !== null) {
      return {
        challenger: duel.result.challengerDistanceMeters,
        challenged: duel.result.challengedDistanceMeters,
        viewer: confirmedViewer && confirmedViewer.distanceMeters,
      };
    }
    return null;
  }

  /** Sélection d'un côté, si le lecteur est membre de l'équipe de son côté ; joueurs masqués écartés. */
  private lineup(
    reading: DuelReading,
    viewerId: string,
    hiddenIds: readonly string[],
    side: DuelReading['viewerSide'],
  ): DuelLineupEntry[] | null {
    if (reading.viewerRole === null) return null;
    const hidden = new Set(hiddenIds);
    const players = this.playersById();
    const entries: DuelLineupEntry[] = [];
    for (const participant of this.participantsOf(reading.duel.id).values()) {
      if (participant.side !== side) continue;
      const player = players.get(participant.playerId);
      if (!player) continue;
      const masked = hidden.has(player.id) || activeAccountRestriction(player) !== null;
      if (player.id !== viewerId && masked) continue;
      entries.push({
        player: toPublicPlayer(player),
        confirmedAt: participant.confirmedAt && new Date(participant.confirmedAt),
      });
    }
    return entries.sort(byUsername);
  }

  /** Membre actuel de l'une des deux équipes, ou participant ; `null` sinon (même réponse qu'un duel inconnu). */
  private actorOf(duel: Duel, playerId: string): Actor | null {
    const membership = this.teams.membershipOf(playerId);
    const memberSide =
      membership?.teamId === duel.challengerTeamId
        ? 'challenger'
        : membership?.teamId === duel.challengedTeamId
          ? 'challenged'
          : null;
    const participant = this.participantsOf(duel.id).get(playerId) ?? null;
    const viewerSide = participant?.side ?? memberSide;
    if (viewerSide === null) return null;
    return { memberSide, role: memberSide === null ? null : (membership?.role ?? null), participant, viewerSide };
  }

  /**
   * Joueur sélectionné qui confirme ou retire sa confirmation, dans l'ordre des refus du port :
   * accès, préparation en cours, puis sélection et appartenance à l'équipe de ce côté.
   */
  private selectedPlayer(
    request: DuelPlayerRequest,
  ): { duel: Duel; participant: DuelParticipant } | DuelConfirmationRefusal {
    const duel = this.duels.get(request.duelId);
    const actor = duel && this.actorOf(duel, request.playerId);
    if (!duel || !actor) return 'not-found';
    if (deriveDuelState(duel, request.at).status !== 'preparing') return 'not-preparing';
    const { participant } = actor;
    if (participant === null || actor.memberSide !== participant.side) return 'not-selected';
    return { duel, participant };
  }

  /** Chaque côté compte exactement `participantCount` confirmations. */
  private bothSidesConfirmed(duel: Duel): boolean {
    const confirmed: Record<DuelSide, number> = { challenger: 0, challenged: 0 };
    for (const participant of this.participantsOf(duel.id).values()) {
      if (participant.confirmedAt !== null) confirmed[participant.side] += 1;
    }
    return confirmed.challenger === duel.participantCount && confirmed.challenged === duel.participantCount;
  }

  /** Clôture : contributions, totaux et issue figés, comme la transaction PostgreSQL. */
  private close(duel: Duel, activities: readonly DuelActivity[], at: Date): void {
    const participants = [...this.participantsOf(duel.id).values()];
    const score = scoreDuel(duel, participants, activities);
    for (const participant of participants) {
      if (participant.confirmedAt !== null) {
        participant.distanceMeters = score.contributions.get(participant.playerId) ?? 0;
      }
    }
    duel.status = 'closed';
    duel.finishedAt = new Date(at);
    const outcome = duelOutcome(score.totals.challenger, score.totals.challenged);
    duel.result = {
      challengerDistanceMeters: score.totals.challenger,
      challengedDistanceMeters: score.totals.challenged,
      outcome,
      points: duel.awardsPoints ? duelPoints(outcome, score.totals, duel.participantCount) : null,
    };
  }

  /** Sorties du dépôt mémoire, marquées comme la colonne `activities.is_simulated`. */
  private duelActivities(): DuelActivity[] {
    return this.activities.all().map((activity) => ({
      ...activity,
      isSimulated: isSimulatedRecording(activity.recording),
    }));
  }

  /** Points d'équipe de chaque côté des duels clos qui en rapportent (`team_duel_points`). */
  private pointsAwarded(): InMemoryTeamPoints[] {
    return [...this.duels.values()].flatMap((duel): InMemoryTeamPoints[] => {
      const { result, finishedAt } = duel;
      if (!result?.points || finishedAt === null) return [];
      return DUEL_SIDES.map((side) => ({
        teamId: teamIdOf(duel, side),
        points: result.points?.[side] ?? 0,
        awardedAt: new Date(finishedAt),
        result: result.outcome === 'draw' ? 'draw' : result.outcome === side ? 'win' : 'loss',
      }));
    });
  }

  /** Duel qui engage l'équipe et n'est pas échu à `at` (`ITeamRepository.standing`). */
  private hasOpenDuel(teamId: string, at: Date): boolean {
    return [...this.duels.values()].some(
      (duel) => engagesTeam(duel, teamId) && (duel.status === 'active' || duel.pendingUntil.getTime() > at.getTime()),
    );
  }

  /** Proposition ou préparation dont l'échéance est passée à `at`. */
  private isOverdue(duel: Duel, at: Date): boolean {
    return (duel.status === 'proposed' || duel.status === 'preparing') && duel.pendingUntil.getTime() <= at.getTime();
  }

  private cancelAt(duel: Duel, finishedAt: Date): void {
    duel.status = 'cancelled';
    duel.finishedAt = new Date(finishedAt);
  }

  /** Duels de l'équipe qui n'ont pas démarré (statut enregistré, échus compris). */
  private notStarted(teamId: string): Duel[] {
    return [...this.duels.values()].filter(
      (duel) =>
        (duel.challengerTeamId === teamId || duel.challengedTeamId === teamId) &&
        (duel.status === 'proposed' || duel.status === 'preparing'),
    );
  }

  /** Départ ou retrait d'un membre : sa sélection disparaît des duels de l'équipe qui n'ont pas démarré. */
  private releaseSelection(teamId: string, playerId: string): void {
    for (const duel of this.notStarted(teamId)) this.participantsOf(duel.id).delete(playerId);
  }

  /**
   * Fermeture d'une équipe : ses duels qui n'ont pas démarré sont annulés. Une échéance déjà
   * dépassée reste l'heure de fin, comme en PostgreSQL (`LEAST(pending_until, at)`).
   */
  private cancelNotStarted(teamId: string, at: Date): void {
    for (const duel of this.notStarted(teamId)) {
      this.cancelAt(duel, new Date(Math.min(duel.pendingUntil.getTime(), at.getTime())));
    }
  }

  /** Blocage, dans un sens ou l'autre, entre un membre actuel de chaque équipe. */
  private async teamsBlocked(teamA: string, teamB: string): Promise<boolean> {
    const others = new Set(this.teams.memberIdsOf(teamB));
    for (const memberId of this.teams.memberIdsOf(teamA)) {
      const hidden = await this.moderation.hiddenPlayerIds(memberId);
      if (hidden.some((playerId) => others.has(playerId))) return true;
    }
    return false;
  }

  /** Membres visibles du capitaine : non sanctionnés et hors `hiddenIds`, lui compris. */
  private visibleMemberIds(teamId: string, captainId: string, hiddenIds: readonly string[]): Set<string> {
    const hidden = new Set(hiddenIds);
    const players = this.playersById();
    return new Set(
      this.teams.memberIdsOf(teamId).filter((playerId) => {
        if (playerId === captainId) return true;
        const player = players.get(playerId);
        return player !== undefined && activeAccountRestriction(player) === null && !hidden.has(playerId);
      }),
    );
  }

  private captainOf(teamId: string): string | null {
    const captainId = this.teams
      .memberIdsOf(teamId)
      .find((playerId) => this.teams.membershipOf(playerId)?.role === 'captain');
    return captainId ?? null;
  }

  private duelTeam(teamId: string): DuelTeam {
    const team = this.teams.teamById(teamId);
    if (!team) throw new Error(`Équipe ${teamId} introuvable pour un duel`);
    return { id: team.id, name: team.name, avatarUrl: teamAvatarPath(team.id, team.avatarUpdatedAt) };
  }

  private participantsOf(duelId: string): Map<string, DuelParticipant> {
    let selected = this.participants.get(duelId);
    if (!selected) {
      selected = new Map();
      this.participants.set(duelId, selected);
    }
    return selected;
  }

  private playersById(): Map<string, Player> {
    return new Map(this.players.all().map((player) => [player.id, player]));
  }
}
