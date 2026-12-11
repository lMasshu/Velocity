import { randomUUID } from 'node:crypto';
import type { ActivityType } from '../../../core/entities/activity.js';
import { activeAccountRestriction, toPublicPlayer, type Player } from '../../../core/entities/player.js';
import type { AvatarImage, StoredAvatar } from '../../../core/ports/avatarRepository.js';
import {
  TEAM_MAX_MEMBERS,
  TEAM_MAX_PENDING_INVITATIONS,
  TEAM_PROFILE_CHANGE_COOLDOWN_MS,
  teamAvatarPath,
  type Team,
  type TeamInvitationStatus,
  type TeamRole,
  type TeamSportSchedule,
  type TeamWeek,
} from '../../../core/entities/team.js';
import type { IModerationRepository } from '../../../core/ports/moderationRepository.js';
import type {
  CaptainRefusal,
  CreatedTeamInvitation,
  ITeamRepository,
  NewTeam,
  ReceivedTeamInvitation,
  SentTeamInvitation,
  TeamCaptainAction,
  TeamInvitationAnswer,
  TeamInvitationRefusal,
  TeamInvitationRequest,
  TeamMemberView,
  TeamMembership,
  TeamProfileChangeResult,
  TeamProfileView,
  TeamRankingEntry,
  TeamStanding,
  TeamSportChoice,
  TeamSummary,
  TeamWeekDistance,
} from '../../../core/ports/teamRepository.js';
import { storedDistanceMeters } from '../../../core/services/duelRules.js';
import { isTeamWeekActivity } from '../../../core/services/teamWeek.js';
import type { InMemoryActivityRepository } from './inMemoryActivityRepo.js';
import type { InMemoryPlayerRepository } from './inMemoryPlayerRepo.js';
import type { InMemorySocialRepository } from './inMemorySocialRepo.js';

interface StoredMember {
  playerId: string;
  teamId: string;
  role: TeamRole;
  joinedAt: Date;
}

interface StoredInvitation {
  id: string;
  teamId: string;
  inviteeId: string;
  inviterId: string;
  status: TeamInvitationStatus;
  createdAt: Date;
  respondedAt: Date | null;
}

/** Choix du sport : `effectiveWeek` est le lundi 00:00 UTC (en millisecondes) où il commence. */
interface StoredSportChoice {
  effectiveWeek: number;
  sport: ActivityType;
  chosenBy: string | null;
  chosenAt: Date;
}

/** Appartenance lue par le dépôt des duels en mémoire. */
export interface InMemoryTeamMembership {
  teamId: string;
  role: TeamRole;
  joinedAt: Date;
}

/**
 * Traitement des duels dans les écritures d'équipe, branché par le dépôt des duels en mémoire
 * (`useDuelHooks`). Appelé dans l'écriture en cours, comme la même transaction PostgreSQL.
 */
export interface InMemoryTeamDuelHooks {
  /** Départ ou retrait : ses sélections dans les duels `proposed` ou `preparing` de l'équipe disparaissent. */
  memberLeft(teamId: string, playerId: string, at: Date): void;
  /** Fermeture : les duels `proposed` ou `preparing` de l'équipe sont annulés. */
  teamClosed(teamId: string, at: Date): void;
  /** Lignes `team_duel_points` : points de chaque côté des duels clos qui en rapportent. */
  pointsAwarded(): InMemoryTeamPoints[];
  /** Duel ouvert non échu à `at` (`ITeamRepository.standing`). */
  hasOpenDuel(teamId: string, at: Date): boolean;
}

/** Points d'une équipe pour un duel clos, et son issue de son point de vue. */
export interface InMemoryTeamPoints {
  teamId: string;
  points: number;
  awardedAt: Date;
  result: 'win' | 'draw' | 'loss';
}

/** Total et bilan d'une équipe non fermée, avant le tri du classement. */
interface TeamTotal {
  team: Team;
  points: number;
  /** Dernier gain de points ; `null` sans duel clos qui en rapporte. */
  reachedAt: number | null;
  wins: number;
  draws: number;
  losses: number;
}

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Pseudo sans tenir compte de la casse, puis identifiant (`lower(username), id` en SQL). */
const byUsername = (a: { username: string; id: string }, b: { username: string; id: string }) =>
  a.username.toLowerCase().localeCompare(b.username.toLowerCase()) || compareIds(a.id, b.id);

/** La plus récente en premier (`created_at DESC, id DESC`). */
const newestFirst = (a: StoredInvitation, b: StoredInvitation) =>
  b.createdAt.getTime() - a.createdAt.getTime() || compareIds(b.id, a.id);

const copyTeam = (team: Team): Team => ({
  id: team.id,
  name: team.name,
  createdAt: new Date(team.createdAt),
  nameChangedAt: team.nameChangedAt && new Date(team.nameChangedAt),
  avatarChangedAt: team.avatarChangedAt && new Date(team.avatarChangedAt),
  avatarUpdatedAt: team.avatarUpdatedAt && new Date(team.avatarUpdatedAt),
  closedAt: team.closedAt && new Date(team.closedAt),
});

/**
 * Équipes en mémoire (tests et développement sans PostgreSQL), mêmes règles que
 * `PgTeamRepository`. Les écritures passent l'une après l'autre (`exclusive`), comme les
 * transactions sous le verrou de l'équipe : deux acceptations simultanées ne créent qu'une
 * appartenance. Le dépôt des duels en mémoire partage cette file et lit les appartenances.
 */
export class InMemoryTeamRepository implements ITeamRepository {
  private readonly teams = new Map<string, Team>();
  private readonly avatars = new Map<string, StoredAvatar>();
  /** Clé : joueur (une seule appartenance, comme la clé primaire `team_members.player_id`). */
  private readonly members = new Map<string, StoredMember>();
  private readonly invitations = new Map<string, StoredInvitation>();
  /** Équipe → choix de sport par semaine d'effet. */
  private readonly sportChoices = new Map<string, Map<number, StoredSportChoice>>();
  private pendingWrite: Promise<void> = Promise.resolve();
  private duelHooks: InMemoryTeamDuelHooks | null = null;

  constructor(
    private readonly players: InMemoryPlayerRepository,
    private readonly activities: InMemoryActivityRepository,
    private readonly social: InMemorySocialRepository,
    private readonly moderation: Pick<IModerationRepository, 'hiddenPlayerIds'>,
  ) {}

  /**
   * Exécute une écriture après les précédentes, comme une transaction sous verrou. File
   * partagée avec le dépôt des duels en mémoire.
   */
  exclusive<T>(write: () => T | Promise<T>): Promise<T> {
    const result = this.pendingWrite.then(write);
    this.pendingWrite = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** Branche le traitement des duels dans les départs, retraits et fermetures d'équipe. */
  useDuelHooks(hooks: InMemoryTeamDuelHooks): void {
    this.duelHooks = hooks;
  }

  /** Appartenance actuelle (copie), ou `null`. */
  membershipOf(playerId: string): InMemoryTeamMembership | null {
    const member = this.members.get(playerId);
    return member ? { teamId: member.teamId, role: member.role, joinedAt: new Date(member.joinedAt) } : null;
  }

  /** Équipe ouverte ou fermée (copie), ou `null`. */
  teamById(teamId: string): Team | null {
    const team = this.teams.get(teamId);
    return team ? copyTeam(team) : null;
  }

  /** Membres actuels d'une équipe, comptes sanctionnés compris. */
  memberIdsOf(teamId: string): string[] {
    return [...this.members.values()].filter((member) => member.teamId === teamId).map((member) => member.playerId);
  }

  async findMembership(playerId: string): Promise<TeamMembership | null> {
    const member = this.members.get(playerId);
    const team = member && this.teams.get(member.teamId);
    if (!member || !team) return null;
    return { team: copyTeam(team), role: member.role, joinedAt: new Date(member.joinedAt) };
  }

  async findPublicProfile(
    teamId: string,
    viewerId: string,
    hiddenIds: readonly string[],
    weekStart: Date,
  ): Promise<TeamProfileView | null> {
    const team = this.teams.get(teamId);
    if (!team || !(await this.isTeamVisibleTo(teamId, viewerId, hiddenIds))) return null;
    return {
      id: team.id,
      name: team.name,
      avatarUrl: teamAvatarPath(team.id, team.avatarUpdatedAt),
      createdAt: new Date(team.createdAt),
      memberCount: this.visibleMemberCount(team.id),
      sport: this.schedule(team.id, weekStart).current,
    };
  }

  async findPublicAvatar(
    teamId: string,
    viewerId: string,
    hiddenIds: readonly string[],
  ): Promise<StoredAvatar | null> {
    if (!(await this.isTeamVisibleTo(teamId, viewerId, hiddenIds))) return null;
    const avatar = this.avatars.get(teamId);
    return avatar
      ? { ...avatar, bytes: Buffer.from(avatar.bytes), updatedAt: new Date(avatar.updatedAt) }
      : null;
  }

  async listVisibleMembers(viewerId: string, hiddenIds: readonly string[]): Promise<TeamMemberView[]> {
    const mine = this.members.get(viewerId);
    if (!mine) return [];
    const hidden = new Set(hiddenIds);
    const players = this.playersById();

    const views: TeamMemberView[] = [];
    for (const member of this.members.values()) {
      if (member.teamId !== mine.teamId) continue;
      const player = players.get(member.playerId);
      if (!player) continue;
      const isViewer = member.playerId === viewerId;
      if (!isViewer && (hidden.has(member.playerId) || this.isRestricted(player))) continue;
      views.push({
        player: toPublicPlayer(player),
        role: member.role,
        joinedAt: new Date(member.joinedAt),
        relation: {
          following: this.social.isFollowing(viewerId, member.playerId),
          followsMe: this.social.isFollowing(member.playerId, viewerId),
        },
      });
    }
    return views.sort(
      (a, b) =>
        Number(b.role === 'captain') - Number(a.role === 'captain') || byUsername(a.player, b.player),
    );
  }

  async sportSchedule(teamId: string, weekStart: Date): Promise<TeamSportSchedule> {
    return this.schedule(teamId, weekStart);
  }

  async weeklyDistances(
    playerIds: readonly string[],
    sport: ActivityType,
    week: TeamWeek,
  ): Promise<TeamWeekDistance[]> {
    const totals = new Map(
      playerIds.map((playerId) => [playerId, { playerId, distanceMeters: 0, activityCount: 0 }]),
    );
    for (const activity of this.activities.all()) {
      const total = totals.get(activity.playerId);
      if (!total || !isTeamWeekActivity(activity, sport, week)) continue;
      // Arrondie par sortie, comme la colonne INTEGER de PostgreSQL.
      total.distanceMeters += storedDistanceMeters(activity.distanceMeters);
      total.activityCount += 1;
    }
    return [...totals.values()];
  }

  async listReceivedInvitations(
    inviteeId: string,
    hiddenIds: readonly string[],
    weekStart: Date,
    limit: number,
  ): Promise<ReceivedTeamInvitation[]> {
    const players = this.playersById();
    const received: ReceivedTeamInvitation[] = [];
    for (const invitation of [...this.invitations.values()].sort(newestFirst)) {
      if (received.length >= limit) break;
      if (invitation.inviteeId !== inviteeId) continue;
      const pending = this.pendingInvitation(invitation, hiddenIds, players);
      if (!pending) continue;
      received.push({
        id: invitation.id,
        createdAt: new Date(invitation.createdAt),
        team: this.summary(pending.team, weekStart),
        inviter: toPublicPlayer(pending.inviter),
      });
    }
    return received;
  }

  async listSentInvitations(
    teamId: string,
    hiddenIds: readonly string[],
    limit: number,
  ): Promise<SentTeamInvitation[]> {
    const hidden = new Set(hiddenIds);
    const players = this.playersById();
    const sent: SentTeamInvitation[] = [];
    for (const invitation of [...this.invitations.values()].sort(newestFirst)) {
      if (sent.length >= limit) break;
      if (invitation.teamId !== teamId || invitation.status !== 'pending') continue;
      const invitee = players.get(invitation.inviteeId);
      if (!invitee || hidden.has(invitee.id) || this.isRestricted(invitee)) continue;
      sent.push({ id: invitation.id, createdAt: new Date(invitation.createdAt), player: toPublicPlayer(invitee) });
    }
    return sent;
  }

  async standing(teamId: string, at: Date): Promise<TeamStanding> {
    const totals = this.totals();
    const own = this.duelHooks?.pointsAwarded().filter((row) => row.teamId === teamId) ?? [];
    const points = own.reduce((sum, row) => sum + row.points, 0);
    const open = totals.some((total) => total.team.id === teamId);
    return {
      points,
      rank: open ? 1 + totals.filter((total) => total.points > points).length : null,
      hasOpenDuel: this.duelHooks?.hasOpenDuel(teamId, at) ?? false,
    };
  }

  async rankTeams(query: {
    viewerId: string;
    hiddenIds: readonly string[];
    weekStart: Date;
    limit: number;
  }): Promise<TeamRankingEntry[]> {
    const totals = this.totals().sort(
      (a, b) =>
        b.points - a.points ||
        (a.reachedAt ?? Infinity) - (b.reachedAt ?? Infinity) ||
        compareIds(a.team.id, b.team.id),
    );
    const entries: TeamRankingEntry[] = [];
    for (const total of totals) {
      if (entries.length >= query.limit) break;
      if (!(await this.isTeamVisibleTo(total.team.id, query.viewerId, query.hiddenIds))) continue;
      entries.push({
        rank: 1 + totals.filter((other) => other.points > total.points).length,
        team: this.summary(total.team, query.weekStart),
        points: total.points,
        wins: total.wins,
        draws: total.draws,
        losses: total.losses,
      });
    }
    return entries;
  }

  async searchOpponents(
    viewerId: string,
    query: string,
    weekStart: Date,
    limit: number,
    sort: 'name' | 'members' = 'name',
    offset = 0,
  ): Promise<TeamSummary[]> {
    const mine = this.members.get(viewerId);
    if (!mine) return [];

    // Joueurs qui ont un blocage, dans un sens ou l'autre, avec un membre de mon équipe.
    const blocked = new Set<string>();
    for (const memberId of this.memberIdsOf(mine.teamId)) {
      for (const hiddenId of await this.moderation.hiddenPlayerIds(memberId)) blocked.add(hiddenId);
    }

    const wanted = query.toLowerCase();
    return [...this.teams.values()]
      .filter(
        (team) =>
          team.closedAt === null &&
          team.id !== mine.teamId &&
          team.name.toLowerCase().includes(wanted) &&
          !this.memberIdsOf(team.id).some((memberId) => blocked.has(memberId)),
      )
      .map((team) => this.summary(team, weekStart))
      .sort((a, b) =>
        (sort === 'members' ? b.memberCount - a.memberCount : 0) ||
        a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || compareIds(a.id, b.id),
      )
      .slice(offset, offset + limit);
  }

  renameTeam(request: { captainId: string; name: string; at: Date }): Promise<TeamProfileChangeResult> {
    return this.exclusive((): TeamProfileChangeResult => {
      const captain = this.captainTeam(request.captainId);
      if (typeof captain === 'string') return captain;
      if (captain.team.name === request.name) return copyTeam(captain.team);

      const availableAt = captain.team.nameChangedAt
        ? new Date(captain.team.nameChangedAt.getTime() + TEAM_PROFILE_CHANGE_COOLDOWN_MS)
        : null;
      if (availableAt && request.at.getTime() < availableAt.getTime()) {
        return { refusal: 'name-cooldown', availableAt };
      }

      captain.team.name = request.name;
      captain.team.nameChangedAt = new Date(request.at);
      return copyTeam(captain.team);
    });
  }

  saveTeamAvatar(request: { captainId: string; image: AvatarImage; at: Date }): Promise<TeamProfileChangeResult> {
    return this.exclusive((): TeamProfileChangeResult => {
      const captain = this.captainTeam(request.captainId);
      if (typeof captain === 'string') return captain;

      const availableAt = captain.team.avatarChangedAt
        ? new Date(captain.team.avatarChangedAt.getTime() + TEAM_PROFILE_CHANGE_COOLDOWN_MS)
        : null;
      if (availableAt && request.at.getTime() < availableAt.getTime()) {
        return { refusal: 'avatar-cooldown', availableAt };
      }

      const updatedAt = new Date(request.at);
      captain.team.avatarChangedAt = updatedAt;
      captain.team.avatarUpdatedAt = updatedAt;
      this.avatars.set(captain.team.id, {
        bytes: Buffer.from(request.image.bytes),
        mime: request.image.mime,
        updatedAt,
      });
      return copyTeam(captain.team);
    });
  }

  removeTeamAvatar(request: { captainId: string; at: Date }): Promise<TeamProfileChangeResult> {
    return this.exclusive((): TeamProfileChangeResult => {
      const captain = this.captainTeam(request.captainId);
      if (typeof captain === 'string') return captain;

      const availableAt = captain.team.avatarChangedAt
        ? new Date(captain.team.avatarChangedAt.getTime() + TEAM_PROFILE_CHANGE_COOLDOWN_MS)
        : null;
      if (availableAt && request.at.getTime() < availableAt.getTime()) {
        return { refusal: 'avatar-cooldown', availableAt };
      }

      this.avatars.delete(captain.team.id);
      captain.team.avatarChangedAt = new Date(request.at);
      captain.team.avatarUpdatedAt = null;
      return copyTeam(captain.team);
    });
  }

  create(team: NewTeam): Promise<TeamMembership | 'already-in-team'> {
    return this.exclusive((): TeamMembership | 'already-in-team' => {
      if (this.members.has(team.captainId)) return 'already-in-team';
      const created: Team = {
        id: randomUUID(),
        name: team.name,
        createdAt: new Date(team.at),
        nameChangedAt: null,
        avatarChangedAt: null,
        avatarUpdatedAt: null,
        closedAt: null,
      };
      this.teams.set(created.id, created);
      this.members.set(team.captainId, {
        playerId: team.captainId,
        teamId: created.id,
        role: 'captain',
        joinedAt: new Date(team.at),
      });
      this.choices(created.id).set(team.week.start.getTime(), {
        effectiveWeek: team.week.start.getTime(),
        sport: team.sport,
        chosenBy: team.captainId,
        chosenAt: new Date(team.at),
      });
      return { team: copyTeam(created), role: 'captain', joinedAt: new Date(team.at) };
    });
  }

  invite(request: TeamInvitationRequest): Promise<CreatedTeamInvitation | TeamInvitationRefusal> {
    return this.exclusive((): CreatedTeamInvitation | TeamInvitationRefusal => {
      const captain = this.captainTeam(request.captainId);
      if (typeof captain === 'string') return captain;
      const { team } = captain;

      if (this.members.get(request.inviteeId)?.teamId === team.id) return 'already-member';
      if (this.visibleMemberCount(team.id) >= TEAM_MAX_MEMBERS) return 'team-full';
      const pending = [...this.invitations.values()].filter(
        (invitation) => invitation.teamId === team.id && invitation.status === 'pending',
      );
      if (pending.some((invitation) => invitation.inviteeId === request.inviteeId)) return 'already-invited';
      if (pending.length >= TEAM_MAX_PENDING_INVITATIONS) return 'too-many-invitations';

      const invitee = this.playersById().get(request.inviteeId);
      // Clé étrangère en PostgreSQL : le service a vérifié le joueur avant.
      if (!invitee) throw new Error(`Joueur invité inconnu : ${request.inviteeId}`);
      const invitation: StoredInvitation = {
        id: randomUUID(),
        teamId: team.id,
        inviteeId: request.inviteeId,
        inviterId: request.captainId,
        status: 'pending',
        createdAt: new Date(request.at),
        respondedAt: null,
      };
      this.invitations.set(invitation.id, invitation);
      return {
        invitation: { id: invitation.id, createdAt: new Date(invitation.createdAt), player: toPublicPlayer(invitee) },
        teamName: team.name,
      };
    });
  }

  cancelInvitation(
    request: TeamCaptainAction & { invitationId: string },
  ): Promise<'cancelled' | CaptainRefusal | 'not-found'> {
    return this.exclusive((): 'cancelled' | CaptainRefusal | 'not-found' => {
      const captain = this.captainTeam(request.captainId);
      if (typeof captain === 'string') return captain;
      const invitation = this.invitations.get(request.invitationId);
      if (!invitation || invitation.teamId !== captain.team.id || invitation.status !== 'pending') {
        return 'not-found';
      }
      this.respond(invitation, 'cancelled', request.at);
      return 'cancelled';
    });
  }

  acceptInvitation(
    answer: TeamInvitationAnswer,
  ): Promise<TeamMembership | 'not-found' | 'already-in-team' | 'team-full'> {
    return this.exclusive((): TeamMembership | 'not-found' | 'already-in-team' | 'team-full' => {
      const invitation = this.invitations.get(answer.invitationId);
      if (!invitation || invitation.inviteeId !== answer.inviteeId) return 'not-found';
      // Avant l'état de l'invitation, comme en PostgreSQL : l'acceptation qui l'a emporté a
      // annulé celle-ci, et le perdant doit apprendre qu'il a déjà une équipe (409).
      if (this.members.has(answer.inviteeId)) return 'already-in-team';
      const pending = this.pendingInvitation(invitation, answer.hiddenIds, this.playersById());
      if (!pending) return 'not-found';
      if (this.visibleMemberCount(pending.team.id) >= TEAM_MAX_MEMBERS) return 'team-full';

      this.members.set(answer.inviteeId, {
        playerId: answer.inviteeId,
        teamId: pending.team.id,
        role: 'member',
        joinedAt: new Date(answer.at),
      });
      this.respond(invitation, 'accepted', answer.at);
      // Ses autres invitations sont devenues sans objet.
      for (const other of this.invitations.values()) {
        if (other.inviteeId === answer.inviteeId && other.status === 'pending') {
          this.respond(other, 'cancelled', answer.at);
        }
      }
      return { team: copyTeam(pending.team), role: 'member', joinedAt: new Date(answer.at) };
    });
  }

  declineInvitation(answer: TeamInvitationAnswer): Promise<'declined' | 'not-found'> {
    return this.exclusive((): 'declined' | 'not-found' => {
      const invitation = this.invitations.get(answer.invitationId);
      if (
        !invitation ||
        invitation.inviteeId !== answer.inviteeId ||
        !this.pendingInvitation(invitation, answer.hiddenIds, this.playersById())
      ) {
        return 'not-found';
      }
      this.respond(invitation, 'declined', answer.at);
      return 'declined';
    });
  }

  transferCaptaincy(
    request: TeamCaptainAction & { newCaptainId: string },
  ): Promise<'transferred' | CaptainRefusal | 'not-member'> {
    return this.exclusive((): 'transferred' | CaptainRefusal | 'not-member' => {
      const captain = this.captainTeam(request.captainId);
      if (typeof captain === 'string') return captain;
      const target = this.visibleMember(captain.team.id, request.newCaptainId);
      if (!target) return 'not-member';
      // Rétrograder avant de promouvoir, comme l'index « un seul capitaine » l'impose en SQL.
      captain.member.role = 'member';
      target.role = 'captain';
      return 'transferred';
    });
  }

  removeMember(
    request: TeamCaptainAction & { memberId: string },
  ): Promise<'removed' | CaptainRefusal | 'not-member'> {
    return this.exclusive((): 'removed' | CaptainRefusal | 'not-member' => {
      const captain = this.captainTeam(request.captainId);
      if (typeof captain === 'string') return captain;
      const target = this.visibleMember(captain.team.id, request.memberId);
      if (!target) return 'not-member';
      this.members.delete(target.playerId);
      this.duelHooks?.memberLeft(captain.team.id, target.playerId, request.at);
      return 'removed';
    });
  }

  leave(request: { playerId: string; at: Date }): Promise<'left' | 'closed' | 'no-team'> {
    return this.exclusive((): 'left' | 'closed' | 'no-team' => {
      const member = this.members.get(request.playerId);
      const team = member && this.teams.get(member.teamId);
      if (!member || !team) return 'no-team';

      this.members.delete(member.playerId);
      this.duelHooks?.memberLeft(team.id, member.playerId, request.at);

      const successor = this.successor(team.id);
      if (!successor) {
        team.closedAt = new Date(request.at);
        for (const invitation of this.invitations.values()) {
          if (invitation.teamId === team.id && invitation.status === 'pending') {
            this.respond(invitation, 'cancelled', request.at);
          }
        }
        this.duelHooks?.teamClosed(team.id, request.at);
        return 'closed';
      }
      if (member.role === 'captain') successor.role = 'captain';
      return 'left';
    });
  }

  scheduleSport(choice: TeamSportChoice): Promise<TeamSportSchedule | CaptainRefusal> {
    return this.exclusive((): TeamSportSchedule | CaptainRefusal => {
      const captain = this.captainTeam(choice.captainId);
      if (typeof captain === 'string') return captain;
      const teamId = captain.team.id;
      const choices = this.choices(teamId);
      const { current } = this.scheduleRows(teamId, choice.week.start);

      if (current.sport === choice.sport) {
        // Retour au sport en cours : plus de changement programmé.
        for (const effectiveWeek of [...choices.keys()]) {
          if (effectiveWeek > current.effectiveWeek) choices.delete(effectiveWeek);
        }
      } else {
        // Plusieurs changements dans la semaine : le dernier l'emporte.
        choices.set(choice.week.end.getTime(), {
          effectiveWeek: choice.week.end.getTime(),
          sport: choice.sport,
          chosenBy: choice.captainId,
          chosenAt: new Date(choice.at),
        });
      }
      return this.schedule(teamId, choice.week.start);
    });
  }

  private async isTeamVisibleTo(
    teamId: string,
    viewerId: string,
    hiddenIds: readonly string[],
  ): Promise<boolean> {
    if (!this.teams.has(teamId)) return false;
    const viewerMembership = this.members.get(viewerId);
    if (!viewerMembership) {
      const hidden = new Set(hiddenIds);
      return !this.memberIdsOf(teamId).some((memberId) => hidden.has(memberId));
    }
    if (viewerMembership.teamId === teamId) return true;

    const blocked = new Set<string>();
    for (const memberId of this.memberIdsOf(viewerMembership.teamId)) {
      for (const hiddenId of await this.moderation.hiddenPlayerIds(memberId)) blocked.add(hiddenId);
    }
    return !this.memberIdsOf(teamId).some((memberId) => blocked.has(memberId));
  }

  /** Total et bilan de chaque équipe non fermée (miroir de `TEAM_TOTALS_SQL`). */
  private totals(): TeamTotal[] {
    const byTeam = new Map<string, TeamTotal>();
    for (const team of this.teams.values()) {
      if (team.closedAt === null) {
        byTeam.set(team.id, { team, points: 0, reachedAt: null, wins: 0, draws: 0, losses: 0 });
      }
    }
    for (const row of this.duelHooks?.pointsAwarded() ?? []) {
      const total = byTeam.get(row.teamId);
      if (!total) continue;
      total.points += row.points;
      // Seul un gain change le total : une ligne à 0 point ne recule pas l'équipe.
      if (row.points > 0) total.reachedAt = Math.max(total.reachedAt ?? 0, row.awardedAt.getTime());
      if (row.result === 'win') total.wins += 1;
      else if (row.result === 'draw') total.draws += 1;
      else total.losses += 1;
    }
    return [...byTeam.values()];
  }

  private playersById(): Map<string, Player> {
    return new Map(this.players.all().map((player) => [player.id, player]));
  }

  private isRestricted(player: Player): boolean {
    return activeAccountRestriction(player) !== null;
  }

  private choices(teamId: string): Map<number, StoredSportChoice> {
    let choices = this.sportChoices.get(teamId);
    if (!choices) {
      choices = new Map();
      this.sportChoices.set(teamId, choices);
    }
    return choices;
  }

  /**
   * Choix en vigueur : le dernier commencé à `weekStart`, sinon le premier (horloge en retard
   * sur celle qui a créé l'équipe) ; `next` : le choix suivant. Même lecture qu'en SQL.
   */
  private scheduleRows(
    teamId: string,
    weekStart: Date,
  ): { current: StoredSportChoice; next: StoredSportChoice | null } {
    const choices = [...this.choices(teamId).values()].sort((a, b) => a.effectiveWeek - b.effectiveWeek);
    const started = choices.filter((choice) => choice.effectiveWeek <= weekStart.getTime()).length;
    const currentIndex = Math.max(started - 1, 0);
    const current = choices[currentIndex];
    if (!current) throw new Error(`Sport de la semaine introuvable pour l'équipe ${teamId}`);
    return { current, next: choices[currentIndex + 1] ?? null };
  }

  private schedule(teamId: string, weekStart: Date): TeamSportSchedule {
    const { current, next } = this.scheduleRows(teamId, weekStart);
    return {
      current: current.sport,
      next: next ? { sport: next.sport, startsAt: new Date(next.effectiveWeek) } : null,
    };
  }

  private summary(team: Team, weekStart: Date): TeamSummary {
    return {
      id: team.id,
      name: team.name,
      avatarUrl: teamAvatarPath(team.id, team.avatarUpdatedAt),
      memberCount: this.visibleMemberCount(team.id),
      sport: this.schedule(team.id, weekStart).current,
    };
  }

  /** Membres non sanctionnés : ceux que compte le plafond de `TEAM_MAX_MEMBERS`. */
  private visibleMemberCount(teamId: string): number {
    const players = this.playersById();
    return this.memberIdsOf(teamId).filter((playerId) => {
      const player = players.get(playerId);
      return player !== undefined && !this.isRestricted(player);
    }).length;
  }

  /** Membre actuel non sanctionné de l'équipe, hors capitaine. */
  private visibleMember(teamId: string, playerId: string): StoredMember | null {
    const member = this.members.get(playerId);
    const player = this.playersById().get(playerId);
    if (!member || member.teamId !== teamId || member.role !== 'member' || !player) return null;
    return this.isRestricted(player) ? null : member;
  }

  /** Équipe du capitaine, ou le refus de l'action. */
  private captainTeam(captainId: string): { team: Team; member: StoredMember } | CaptainRefusal {
    const member = this.members.get(captainId);
    const team = member && this.teams.get(member.teamId);
    if (!member || !team || team.closedAt !== null) return 'no-team';
    if (member.role !== 'captain') return 'not-captain';
    return { team, member };
  }

  /**
   * Invitation encore valable pour son destinataire : en attente, équipe ouverte, auteur ni
   * sanctionné ni dans `hiddenIds` (filtre de la boîte de réception et des réponses).
   */
  private pendingInvitation(
    invitation: StoredInvitation,
    hiddenIds: readonly string[],
    players: Map<string, Player>,
  ): { team: Team; inviter: Player } | null {
    if (invitation.status !== 'pending' || hiddenIds.includes(invitation.inviterId)) return null;
    const team = this.teams.get(invitation.teamId);
    const inviter = players.get(invitation.inviterId);
    if (!team || team.closedAt !== null || !inviter || this.isRestricted(inviter)) return null;
    return { team, inviter };
  }

  /** Successeur du capitaine : le membre non sanctionné le plus ancien, sinon le plus ancien. */
  private successor(teamId: string): StoredMember | null {
    const players = this.playersById();
    const restricted = (member: StoredMember) => {
      const player = players.get(member.playerId);
      return player === undefined || this.isRestricted(player);
    };
    const [first] = [...this.members.values()]
      .filter((member) => member.teamId === teamId)
      .sort(
        (a, b) =>
          Number(restricted(a)) - Number(restricted(b)) ||
          a.joinedAt.getTime() - b.joinedAt.getTime() ||
          compareIds(a.playerId, b.playerId),
      );
    return first ?? null;
  }

  private respond(invitation: StoredInvitation, status: TeamInvitationStatus, at: Date): void {
    invitation.status = status;
    invitation.respondedAt = new Date(at);
  }
}
