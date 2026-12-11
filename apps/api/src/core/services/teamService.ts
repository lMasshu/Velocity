import type { ActivityType } from '../entities/activity.js';
import { activeAccountRestriction, toPublicPlayer, type PublicPlayer } from '../entities/player.js';
import {
  normalizeTeamName,
  TEAM_MAX_PENDING_INVITATIONS,
  TEAM_PROFILE_CHANGE_COOLDOWN_MS,
  TEAM_RECEIVED_INVITATIONS_LIMIT,
  TEAM_SEARCH_LIMIT,
  type Team,
  type TeamRole,
  type TeamSportSchedule,
  type TeamWeek,
} from '../entities/team.js';
import type { IModerationRepository } from '../ports/moderationRepository.js';
import type { INotificationRepository } from '../ports/notificationRepository.js';
import type { IPlayerRepository } from '../ports/playerRepository.js';
import type { ISocialRepository } from '../ports/socialRepository.js';
import type { StoredAvatar } from '../ports/avatarRepository.js';
import type {
  CreatedTeamInvitation,
  ITeamRepository,
  ReceivedTeamInvitation,
  SentTeamInvitation,
  TeamMemberView,
  TeamMembership,
  TeamProfileChangeResult,
  TeamProfileView,
  TeamRankingEntry,
  TeamStanding,
  TeamSummary,
} from '../ports/teamRepository.js';
import { rankByDistance } from './distanceRanking.js';
import { decodeAvatar } from './avatarService.js';
import { canSeeActivities, canSeeTeamDistance } from './profileVisibility.js';
import { teamWeek } from './teamWeek.js';

/**
 * Refus métier d'une action d'équipe. La route le traduit en réponse HTTP (statut, code et
 * message du contrat, docs/api-reference.md, « Équipes et duels »).
 */
export type TeamRefusal =
  /** Le compte du jeton n'existe plus. */
  | 'unknown-account'
  /** Son propre identifiant, là où un autre joueur est attendu. */
  | 'invalid-player'
  | 'invalid-team-name'
  | 'no-team'
  | 'not-captain'
  | 'already-in-team'
  /** Inconnu, banni ou suspendu, bloqué dans un sens ou l'autre, ou pas un membre visible. */
  | 'player-not-found'
  | 'private-account'
  | 'already-member'
  | 'team-full'
  | 'already-invited'
  | 'too-many-invitations'
  | 'invitation-not-found';

export class TeamActionError extends Error {
  constructor(readonly refusal: TeamRefusal) {
    super(`Action d'équipe refusée : ${refusal}`);
    this.name = 'TeamActionError';
  }
}

export class TeamProfileCooldownError extends Error {
  constructor(
    readonly field: 'name' | 'avatar',
    readonly availableAt: Date,
  ) {
    super(`Modification du champ ${field} disponible à ${availableAt.toISOString()}`);
    this.name = 'TeamProfileCooldownError';
  }
}

/** Membre de mon équipe tel que je le vois : jamais de distance ici. */
export interface TeamMemberEntry {
  player: PublicPlayer;
  role: TeamRole;
  joinedAt: Date;
  isMe: boolean;
}

/** « Mon équipe » : `GET /api/teams/me`, création, acceptation d'une invitation. */
export interface MyTeamView {
  team: Team;
  myRole: TeamRole;
  sport: TeamSportSchedule;
  members: TeamMemberEntry[];
  /** `null` signifie disponible maintenant ; sinon instant serveur du prochain changement. */
  nameEditableAt: Date | null;
  /** `null` signifie disponible maintenant ; sinon instant serveur du prochain changement. */
  avatarEditableAt: Date | null;
  /** Points d'équipe, rang au classement général et duel ouvert (#199). */
  standing: TeamStanding;
}

/** Profil public d'une équipe, avec ses points d'équipe (#199). */
export interface TeamPublicProfile extends TeamProfileView {
  standing: TeamStanding;
}

/** Classement général des équipes (#199) et la place de l'équipe du lecteur. */
export interface TeamRankingView {
  teams: TeamRankingEntry[];
  /** Équipe du lecteur, même hors des lignes renvoyées ; `null` sans équipe. */
  me: { rank: number; points: number } | null;
}

/** Ligne classée : distance visible du lecteur, rang de compétition (1, 1, 3). */
export interface TeamLeaderboardEntry {
  rank: number;
  isMe: boolean;
  player: PublicPlayer;
  role: TeamRole;
  distanceMeters: number;
  activityCount: number;
}

/** Classement hebdomadaire. `unranked` : comptes privés dont la distance est cachée au lecteur. */
export interface TeamLeaderboardView {
  week: TeamWeek;
  sport: ActivityType;
  entries: TeamLeaderboardEntry[];
  unranked: { player: PublicPlayer; role: TeamRole }[];
}

export interface TeamServiceOptions {
  /** Horloge : semaine UTC et heure des écritures. `new Date()` par défaut. */
  now?: () => Date;
  /** Une notification perdue ne fait jamais échouer l'action qui la déclenche. */
  onNotificationError?: (error: unknown) => void;
}

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function editableAt(changedAt: Date | null, now: Date): Date | null {
  if (!changedAt) return null;
  const availableAt = new Date(changedAt.getTime() + TEAM_PROFILE_CHANGE_COOLDOWN_MS);
  return availableAt.getTime() <= now.getTime() ? null : availableAt;
}

/** Pseudo sans tenir compte de la casse, puis identifiant : ordre des membres non classés. */
const byUsernameThenId = (a: { player: PublicPlayer }, b: { player: PublicPlayer }) =>
  a.player.username.toLowerCase().localeCompare(b.player.username.toLowerCase()) ||
  compareIds(a.player.id, b.player.id);

/**
 * Équipes, invitations et classement hebdomadaire (#150). L'équipe est toujours celle du joueur
 * authentifié : aucune méthode ne lit une équipe pour quelqu'un qui n'en est pas membre, hors
 * recherche d'adversaire et invitations reçues. Les contrôles suivent l'ordre des erreurs du
 * contrat : seule la première rencontrée est renvoyée.
 *
 * Blocages (`hiddenPlayerIds`, dans les deux sens) et comptes sanctionnés
 * (`activeAccountRestriction`) : un joueur masqué est introuvable, et les dépôts l'écartent de
 * chaque liste avant la limite. Un blocage ne change pas l'appartenance.
 */
export class TeamService {
  private readonly now: () => Date;
  private readonly onNotificationError: (error: unknown) => void;

  constructor(
    private readonly teams: ITeamRepository,
    private readonly players: Pick<IPlayerRepository, 'findById'>,
    private readonly social: Pick<ISocialRepository, 'followRelationship'>,
    private readonly moderation: Pick<IModerationRepository, 'hiddenPlayerIds'>,
    private readonly notifications: Pick<INotificationRepository, 'addGameEvent'>,
    options: TeamServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.onNotificationError =
      options.onNotificationError ??
      ((error) => console.error('Notification d’équipe non enregistrée', error));
  }

  /** Mon équipe, ou `null` sans équipe. */
  async myTeam(playerId: string): Promise<MyTeamView | null> {
    const membership = await this.teams.findMembership(playerId);
    if (!membership) return null;

    const view = await this.teamView(playerId, membership);
    // Parti entre les deux lectures : plus d'équipe à montrer.
    return view.members.some((member) => member.isMe) ? view : null;
  }

  /**
   * Crée une équipe dont le joueur devient capitaine. Le sport vaut dès la semaine en cours ;
   * ses invitations reçues restent en attente (les accepter répondra `already-in-team`).
   */
  async create(playerId: string, rawName: string, sport: ActivityType): Promise<MyTeamView> {
    const name = normalizeTeamName(rawName);
    if (name === null) throw new TeamActionError('invalid-team-name');

    const player = await this.players.findById(playerId);
    if (!player) throw new TeamActionError('unknown-account');

    const at = this.now();
    const created = await this.teams.create({ captainId: playerId, name, sport, week: teamWeek(at), at });
    if (created === 'already-in-team') throw new TeamActionError('already-in-team');

    return {
      team: created.team,
      myRole: created.role,
      sport: { current: sport, next: null },
      members: [
        { player: toPublicPlayer(player), role: created.role, joinedAt: created.joinedAt, isMe: true },
      ],
      nameEditableAt: null,
      avatarEditableAt: null,
      standing: await this.teams.standing(created.team.id, at),
    };
  }

  async publicProfile(viewerId: string, teamId: string): Promise<TeamPublicProfile | null> {
    const now = this.now();
    const hiddenIds = await this.moderation.hiddenPlayerIds(viewerId);
    const profile = await this.teams.findPublicProfile(teamId, viewerId, hiddenIds, teamWeek(now).start);
    if (!profile) return null;
    return { ...profile, standing: await this.teams.standing(profile.id, now) };
  }

  /**
   * Classement général des équipes par points d'équipe (#199), `limit` lignes au plus. Toute
   * personne connectée le consulte, avec ou sans équipe ; les équipes cachées par un blocage
   * sont écartées.
   */
  async teamRanking(viewerId: string, limit: number): Promise<TeamRankingView> {
    const now = this.now();
    const [hiddenIds, membership] = await Promise.all([
      this.moderation.hiddenPlayerIds(viewerId),
      this.teams.findMembership(viewerId),
    ]);
    const [teams, standing] = await Promise.all([
      this.teams.rankTeams({ viewerId, hiddenIds, weekStart: teamWeek(now).start, limit }),
      membership ? this.teams.standing(membership.team.id, now) : Promise.resolve(null),
    ]);
    const me = standing && standing.rank !== null ? { rank: standing.rank, points: standing.points } : null;
    return { teams, me };
  }

  async visibleTeamName(viewerId: string, playerId: string): Promise<string | undefined> {
    const membership = await this.teams.findMembership(playerId);
    if (!membership) return undefined;
    return (await this.publicProfile(viewerId, membership.team.id))?.name;
  }

  async publicAvatar(viewerId: string, teamId: string): Promise<StoredAvatar | null> {
    const hiddenIds = await this.moderation.hiddenPlayerIds(viewerId);
    return this.teams.findPublicAvatar(teamId, viewerId, hiddenIds);
  }

  async renameTeam(captainId: string, rawName: string): Promise<MyTeamView> {
    const name = normalizeTeamName(rawName);
    if (name === null) throw new TeamActionError('invalid-team-name');
    await this.requireCaptain(captainId);
    const result = await this.teams.renameTeam({ captainId, name, at: this.now() });
    this.throwProfileChangeRefusal(result, 'name');
    return this.updatedMyTeam(captainId);
  }

  async uploadTeamAvatar(captainId: string, dataUrl: string): Promise<MyTeamView> {
    await this.requireCaptain(captainId);
    const image = decodeAvatar(dataUrl);
    const result = await this.teams.saveTeamAvatar({ captainId, image, at: this.now() });
    this.throwProfileChangeRefusal(result, 'avatar');
    return this.updatedMyTeam(captainId);
  }

  async removeTeamAvatar(captainId: string): Promise<MyTeamView> {
    await this.requireCaptain(captainId);
    const result = await this.teams.removeTeamAvatar({ captainId, at: this.now() });
    this.throwProfileChangeRefusal(result, 'avatar');
    return this.updatedMyTeam(captainId);
  }

  /**
   * Classement hebdomadaire : semaine UTC en cours, sport de la semaine. Seules les distances
   * que `canSeeTeamDistance` montre au lecteur sont lues et classées ; les comptes privés dont
   * il n'est pas ami réciproque figurent sans rang ni distance. Pas de total d'équipe : il
   * ferait déduire une distance privée.
   */
  async leaderboard(playerId: string): Promise<TeamLeaderboardView> {
    const membership = await this.requireMembership(playerId);
    const week = teamWeek(this.now());
    const hidden = await this.moderation.hiddenPlayerIds(playerId);
    const [members, schedule] = await Promise.all([
      this.teams.listVisibleMembers(playerId, hidden),
      this.teams.sportSchedule(membership.team.id, week.start),
    ]);
    if (members.length === 0) throw new TeamActionError('no-team');

    const showsDistance = (member: TeamMemberView) =>
      canSeeTeamDistance(member.player, playerId, member.relation);
    const ranked = members.filter(showsDistance);
    const unranked = members.filter((member) => !showsDistance(member));

    const distances = await this.teams.weeklyDistances(
      ranked.map((member) => member.player.id),
      schedule.current,
      week,
    );
    const byPlayer = new Map(distances.map((distance) => [distance.playerId, distance]));
    const rows = ranked.map((member) => ({
      player: member.player,
      role: member.role,
      distanceMeters: byPlayer.get(member.player.id)?.distanceMeters ?? 0,
      activityCount: byPlayer.get(member.player.id)?.activityCount ?? 0,
    }));

    return {
      week,
      sport: schedule.current,
      entries: rankByDistance(rows).map((row) => ({
        rank: row.rank,
        isMe: row.player.id === playerId,
        player: row.player,
        role: row.role,
        distanceMeters: row.distanceMeters,
        activityCount: row.activityCount,
      })),
      unranked: [...unranked]
        .sort(byUsernameThenId)
        .map((member) => ({ player: member.player, role: member.role })),
    };
  }

  /** Programme le sport à partir du lundi suivant (capitaine). */
  async scheduleSport(playerId: string, sport: ActivityType): Promise<TeamSportSchedule> {
    const at = this.now();
    const schedule = await this.teams.scheduleSport({ captainId: playerId, sport, week: teamWeek(at), at });
    if (typeof schedule === 'string') throw new TeamActionError(schedule);
    return schedule;
  }

  /** Invitations en attente de mon équipe (capitaine), invités masqués exclus. */
  async sentInvitations(playerId: string): Promise<SentTeamInvitation[]> {
    const membership = await this.requireCaptain(playerId);
    const hidden = await this.moderation.hiddenPlayerIds(playerId);
    return this.teams.listSentInvitations(membership.team.id, hidden, TEAM_MAX_PENDING_INVITATIONS);
  }

  /**
   * Invitation par le capitaine. La cible doit être visible du capitaine (ni inconnue, ni
   * sanctionnée, ni bloquée dans un sens ou l'autre) et, pour un compte privé, son amie
   * réciproque. Un joueur d'une autre équipe peut être invité : son acceptation échouera tant
   * qu'il n'aura pas quitté son équipe. La notification part après l'enregistrement, au mieux.
   */
  async invite(captainId: string, inviteeId: string): Promise<SentTeamInvitation> {
    if (inviteeId === captainId) throw new TeamActionError('invalid-player');
    await this.requireCaptain(captainId);

    const [invitee, hidden] = await Promise.all([
      this.players.findById(inviteeId),
      this.moderation.hiddenPlayerIds(captainId),
    ]);
    if (!invitee || activeAccountRestriction(invitee) || hidden.includes(inviteeId)) {
      throw new TeamActionError('player-not-found');
    }
    if (invitee.accountVisibility === 'private') {
      const relation = await this.social.followRelationship(captainId, inviteeId);
      if (!canSeeActivities(invitee, relation)) throw new TeamActionError('private-account');
    }

    const created = await this.teams.invite({ captainId, inviteeId, at: this.now() });
    if (typeof created === 'string') throw new TeamActionError(created);

    await this.notifyInvitation(inviteeId, created);
    return created.invitation;
  }

  /** Annule une invitation en attente de mon équipe (capitaine). */
  async cancelInvitation(captainId: string, invitationId: string): Promise<void> {
    const result = await this.teams.cancelInvitation({ captainId, invitationId, at: this.now() });
    if (result === 'not-found') throw new TeamActionError('invitation-not-found');
    if (result !== 'cancelled') throw new TeamActionError(result);
  }

  /** Boîte de réception Équipes : elle fait foi, que la notification soit arrivée ou non. */
  async receivedInvitations(playerId: string): Promise<ReceivedTeamInvitation[]> {
    const hidden = await this.moderation.hiddenPlayerIds(playerId);
    return this.teams.listReceivedInvitations(
      playerId,
      hidden,
      teamWeek(this.now()).start,
      TEAM_RECEIVED_INVITATIONS_LIMIT,
    );
  }

  /** Acceptation : nouvelle appartenance, autres invitations en attente annulées. */
  async acceptInvitation(playerId: string, invitationId: string): Promise<MyTeamView> {
    const hidden = await this.moderation.hiddenPlayerIds(playerId);
    const membership = await this.teams.acceptInvitation({
      inviteeId: playerId,
      invitationId,
      hiddenIds: hidden,
      at: this.now(),
    });
    if (membership === 'not-found') throw new TeamActionError('invitation-not-found');
    if (typeof membership === 'string') throw new TeamActionError(membership);

    return this.teamView(playerId, membership, hidden);
  }

  async declineInvitation(playerId: string, invitationId: string): Promise<void> {
    const hidden = await this.moderation.hiddenPlayerIds(playerId);
    const result = await this.teams.declineInvitation({
      inviteeId: playerId,
      invitationId,
      hiddenIds: hidden,
      at: this.now(),
    });
    if (result === 'not-found') throw new TeamActionError('invitation-not-found');
  }

  /** Transmet le rôle de capitaine à un membre visible ; l'ancien capitaine devient membre. */
  async transferCaptaincy(captainId: string, newCaptainId: string): Promise<void> {
    if (newCaptainId === captainId) throw new TeamActionError('invalid-player');
    await this.requireCaptain(captainId);
    await this.requireVisibleTo(captainId, newCaptainId);

    const result = await this.teams.transferCaptaincy({ captainId, newCaptainId, at: this.now() });
    if (result === 'not-member') throw new TeamActionError('player-not-found');
    if (result !== 'transferred') throw new TeamActionError(result);
  }

  /**
   * Retire un membre visible (capitaine). Il perd sa sélection dans les duels de l'équipe qui
   * n'ont pas démarré ; un duel en cours garde sa liste figée.
   */
  async removeMember(captainId: string, memberId: string): Promise<void> {
    if (memberId === captainId) throw new TeamActionError('invalid-player');
    await this.requireCaptain(captainId);
    await this.requireVisibleTo(captainId, memberId);

    const result = await this.teams.removeMember({ captainId, memberId, at: this.now() });
    if (result === 'not-member') throw new TeamActionError('player-not-found');
    if (result !== 'removed') throw new TeamActionError(result);
  }

  /**
   * Quitte son équipe. Le rôle de capitaine passe au membre non sanctionné le plus ancien ; le
   * départ du dernier membre ferme l'équipe (voir `ITeamRepository.leave`).
   */
  async leave(playerId: string): Promise<'left' | 'closed'> {
    const result = await this.teams.leave({ playerId, at: this.now() });
    if (result === 'no-team') throw new TeamActionError('no-team');
    return result;
  }

  /** Équipes adverses dont le nom contient `query` (membre d'une équipe). */
  async searchOpponents(
    playerId: string,
    query: string,
    sort: 'name' | 'members',
    page: number,
  ): Promise<{ teams: TeamSummary[]; hasMore: boolean }> {
    await this.requireMembership(playerId);
    const teams = await this.teams.searchOpponents(
      playerId, query, teamWeek(this.now()).start, TEAM_SEARCH_LIMIT + 1,
      sort, (page - 1) * TEAM_SEARCH_LIMIT,
    );
    return { teams: teams.slice(0, TEAM_SEARCH_LIMIT), hasMore: teams.length > TEAM_SEARCH_LIMIT };
  }

  private async updatedMyTeam(playerId: string): Promise<MyTeamView> {
    const team = await this.myTeam(playerId);
    if (!team) throw new TeamActionError('no-team');
    return team;
  }

  private throwProfileChangeRefusal(result: TeamProfileChangeResult, field: 'name' | 'avatar'): void {
    if (typeof result === 'string') throw new TeamActionError(result);
    if (!('refusal' in result)) return;
    if (result.refusal !== `${field}-cooldown`) {
      throw new Error(`Refus d'équipe incohérent pour le champ ${field} : ${result.refusal}`);
    }
    throw new TeamProfileCooldownError(field, result.availableAt);
  }

  private async requireMembership(playerId: string): Promise<TeamMembership> {
    const membership = await this.teams.findMembership(playerId);
    if (!membership) throw new TeamActionError('no-team');
    return membership;
  }

  /** Première vérification des actions du capitaine ; le dépôt la refait sous le verrou. */
  private async requireCaptain(playerId: string): Promise<TeamMembership> {
    const membership = await this.requireMembership(playerId);
    if (membership.role !== 'captain') throw new TeamActionError('not-captain');
    return membership;
  }

  /** Un joueur bloqué dans un sens ou l'autre est introuvable, comme un inconnu. */
  private async requireVisibleTo(viewerId: string, playerId: string): Promise<void> {
    const hidden = await this.moderation.hiddenPlayerIds(viewerId);
    if (hidden.includes(playerId)) throw new TeamActionError('player-not-found');
  }

  private async teamView(
    playerId: string,
    membership: TeamMembership,
    hiddenIds?: readonly string[],
  ): Promise<MyTeamView> {
    const now = this.now();
    const hidden = hiddenIds ?? (await this.moderation.hiddenPlayerIds(playerId));
    const [members, sport, standing] = await Promise.all([
      this.teams.listVisibleMembers(playerId, hidden),
      this.teams.sportSchedule(membership.team.id, teamWeek(now).start),
      this.teams.standing(membership.team.id, now),
    ]);
    const entries = members.map((member) => ({
      player: member.player,
      role: member.role,
      joinedAt: member.joinedAt,
      isMe: member.player.id === playerId,
    }));
    // Rôle lu avec la liste : la réponse reste cohérente si le rôle vient d'être transmis.
    const myRole = entries.find((entry) => entry.isMe)?.role ?? membership.role;
    return {
      team: membership.team,
      myRole,
      sport,
      members: entries,
      nameEditableAt: editableAt(membership.team.nameChangedAt, now),
      avatarEditableAt: editableAt(membership.team.avatarChangedAt, now),
      standing,
    };
  }

  private async notifyInvitation(inviteeId: string, created: CreatedTeamInvitation): Promise<void> {
    const invitationId = created.invitation.id;
    try {
      await this.notifications.addGameEvent(
        inviteeId,
        { type: 'team_invitation', data: { invitationId, teamName: created.teamName } },
        invitationId,
      );
    } catch (error) {
      this.onNotificationError(error);
    }
  }
}
