import type { ClientBase, Pool, PoolClient } from 'pg';
import type { ActivityType } from '../../../core/entities/activity.js';
import type { AvatarImage, StoredAvatar } from '../../../core/ports/avatarRepository.js';
import {
  TEAM_MAX_MEMBERS,
  TEAM_MAX_PENDING_INVITATIONS,
  TEAM_PROFILE_CHANGE_COOLDOWN_MS,
  teamAvatarPath,
  type Team,
  type TeamRole,
  type TeamSportSchedule,
  type TeamWeek,
} from '../../../core/entities/team.js';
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
  TeamSportChoice,
  TeamStanding,
  TeamSummary,
  TeamWeekDistance,
} from '../../../core/ports/teamRepository.js';
import { restrictedAccountSql, visibleAccountSql } from './accountRestriction.js';
import { isUuid } from './pgErrors.js';
import { PUBLIC_COLUMNS, toPublicPlayer, type PublicPlayerRow } from './pgSocialRepo.js';

type Db = Pick<ClientBase, 'query'>;

/** Issue d'une transaction : `commit` valide ses écritures, `rollback` les annule. */
type Outcome<T> = { commit: T } | { rollback: T };

interface TeamRow {
  team_id: string;
  team_name: string;
  team_created_at: Date;
  team_name_changed_at: Date | null;
  team_avatar_changed_at: Date | null;
  team_avatar_updated_at: Date | null;
  team_closed_at: Date | null;
}

/** Équipe `t`, sous des noms qui ne croisent pas ceux de `PUBLIC_COLUMNS`. */
const TEAM_COLUMNS =
  't.id AS team_id, t.name AS team_name, t.created_at AS team_created_at, ' +
  't.name_changed_at AS team_name_changed_at, t.avatar_changed_at AS team_avatar_changed_at, ' +
  't.avatar_updated_at AS team_avatar_updated_at, t.closed_at AS team_closed_at';

interface MembershipRow extends TeamRow {
  role: TeamRole;
  joined_at: Date;
}

interface MemberRow extends PublicPlayerRow {
  role: TeamRole;
  joined_at: Date;
  following: boolean;
  follows_me: boolean;
}

interface SummaryRow {
  team_id: string;
  team_name: string;
  team_avatar_updated_at: Date | null;
  member_count: number;
  team_sport: ActivityType;
}

interface RankingRow extends SummaryRow {
  rank: number;
  points: number;
  wins: number;
  draws: number;
  losses: number;
}

interface TeamProfileRow extends TeamRow {
  member_count: number;
  team_sport: ActivityType;
}

interface InvitationRow extends PublicPlayerRow {
  invitation_id: string;
  invited_at: Date;
}

interface ScheduleRow {
  sport: ActivityType;
  starts_at: Date;
}

function toTeam(row: TeamRow): Team {
  return {
    id: row.team_id,
    name: row.team_name,
    createdAt: row.team_created_at,
    nameChangedAt: row.team_name_changed_at,
    avatarChangedAt: row.team_avatar_changed_at,
    avatarUpdatedAt: row.team_avatar_updated_at,
    closedAt: row.team_closed_at,
  };
}

function toSummary(row: SummaryRow): TeamSummary {
  return {
    id: row.team_id,
    name: row.team_name,
    avatarUrl: teamAvatarPath(row.team_id, row.team_avatar_updated_at),
    memberCount: row.member_count,
    sport: row.team_sport,
  };
}

function toProfile(row: TeamProfileRow): TeamProfileView {
  return {
    id: row.team_id,
    name: row.team_name,
    avatarUrl: teamAvatarPath(row.team_id, row.team_avatar_updated_at),
    createdAt: row.team_created_at,
    memberCount: row.member_count,
    sport: row.team_sport,
  };
}

function toSchedule(rows: { current: ScheduleRow; next: ScheduleRow | null }): TeamSportSchedule {
  return {
    current: rows.current.sport,
    next: rows.next ? { sport: rows.next.sport, startsAt: rows.next.starts_at } : null,
  };
}

/**
 * Jour UTC d'une borne de semaine (paramètre `$n`), pour la colonne DATE `effective_week` :
 * node-postgres enverrait sinon la date dans le fuseau du serveur.
 */
function utcDay(param: string): string {
  return `(${param}::timestamptz AT TIME ZONE 'UTC')::date`;
}

/**
 * Membres non sanctionnés de l'équipe (ceux que compte le plafond de `TEAM_MAX_MEMBERS`).
 * `restrictedAccountSql` dans un `NOT EXISTS` lit l'index partiel des comptes restreints.
 */
function memberCountSql(team: string): string {
  return `(SELECT count(*)::int FROM team_members cm
            WHERE cm.team_id = ${team}
              AND NOT EXISTS (SELECT 1 FROM players r
                               WHERE r.id = cm.player_id AND ${restrictedAccountSql('r')}))`;
}

/**
 * Sport de la semaine qui commence à `weekStart` (paramètre `$n`) : le dernier choix commencé,
 * sinon le premier (horloge en retard sur celle qui a créé l'équipe). Lu par la clé primaire.
 */
function currentSportSql(team: string, weekStart: string): string {
  return `COALESCE(
            (SELECT s.activity_type FROM team_weekly_sports s
              WHERE s.team_id = ${team} AND s.effective_week <= ${utcDay(weekStart)}
              ORDER BY s.effective_week DESC LIMIT 1),
            (SELECT s.activity_type FROM team_weekly_sports s
              WHERE s.team_id = ${team}
              ORDER BY s.effective_week LIMIT 1))`;
}

/**
 * Total de points et bilan de chaque équipe non fermée (#199), rang de compétition par points
 * décroissants. Bilan : duels qui ont rapporté des points, d'après l'issue figée du duel.
 */
const TEAM_TOTALS_SQL = `SELECT t.id,
         COALESCE(SUM(tp.points), 0)::int AS points,
         MAX(tp.awarded_at) FILTER (WHERE tp.points > 0) AS reached_at,
         count(*) FILTER (WHERE d.outcome = tp.side)::int AS wins,
         count(*) FILTER (WHERE d.outcome = 'draw')::int AS draws,
         count(*) FILTER (WHERE d.outcome <> 'draw' AND d.outcome <> tp.side)::int AS losses
    FROM teams t
    LEFT JOIN team_duel_points tp ON tp.team_id = t.id
    LEFT JOIN duels d ON d.id = tp.duel_id
   WHERE t.closed_at IS NULL
   GROUP BY t.id`;

/** Échappe les jokers de LIKE, comme `likePattern` (pgSocialRepo.ts) : « 50% » cherche « 50% ». */
function likePattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * Équipes, invitations, sport de la semaine et classement hebdomadaire en PostgreSQL (#150).
 *
 * Toute écriture sur une équipe est une transaction qui commence par le verrou de sa ligne
 * `teams` (`lockTeam`, `lockMembership`), puis relit sous ce verrou ce qu'elle vérifie. Ordre
 * des verrous, partagé avec le dépôt des duels : équipes (par `id` croissant), invitations,
 * duels (par `id` croissant), participants ; jamais `players`. Une seule appartenance par
 * `INSERT … ON CONFLICT (player_id) DO NOTHING RETURNING`, sans jamais attraper l'erreur 23505.
 */
export class PgTeamRepository implements ITeamRepository {
  constructor(private readonly pool: Pool) {}

  async findMembership(playerId: string): Promise<TeamMembership | null> {
    if (!isUuid(playerId)) return null;
    const { rows } = await this.pool.query<MembershipRow>(
      `SELECT ${TEAM_COLUMNS}, m.role, m.joined_at
         FROM team_members m
         JOIN teams t ON t.id = m.team_id
        WHERE m.player_id = $1`,
      [playerId],
    );
    const [row] = rows;
    return row ? { team: toTeam(row), role: row.role, joinedAt: row.joined_at } : null;
  }

  async findPublicProfile(
    teamId: string,
    viewerId: string,
    hiddenIds: readonly string[],
    weekStart: Date,
  ): Promise<TeamProfileView | null> {
    if (!isUuid(teamId) || !isUuid(viewerId)) return null;
    const visible = await this.isTeamVisibleTo(teamId, viewerId, hiddenIds);
    if (!visible) return null;
    const { rows } = await this.pool.query<TeamProfileRow>(
      `SELECT ${TEAM_COLUMNS},
              ${memberCountSql('t.id')} AS member_count,
              ${currentSportSql('t.id', '$2')} AS team_sport
         FROM teams t
        WHERE t.id = $1`,
      [teamId, weekStart],
    );
    const [row] = rows;
    return row ? toProfile(row) : null;
  }

  async findPublicAvatar(
    teamId: string,
    viewerId: string,
    hiddenIds: readonly string[],
  ): Promise<StoredAvatar | null> {
    if (!isUuid(teamId) || !isUuid(viewerId)) return null;
    const visible = await this.isTeamVisibleTo(teamId, viewerId, hiddenIds);
    if (!visible) return null;
    const { rows } = await this.pool.query<{
      avatar_image: Buffer;
      avatar_mime: 'image/jpeg' | 'image/png' | 'image/webp';
      avatar_updated_at: Date;
    }>(
      `SELECT avatar_image, avatar_mime, avatar_updated_at
         FROM teams
        WHERE id = $1 AND avatar_image IS NOT NULL`,
      [teamId],
    );
    const [row] = rows;
    return row
      ? { bytes: row.avatar_image, mime: row.avatar_mime, updatedAt: row.avatar_updated_at }
      : null;
  }

  async listVisibleMembers(viewerId: string, hiddenIds: readonly string[]): Promise<TeamMemberView[]> {
    if (!isUuid(viewerId)) return [];
    // L'équipe vient de l'appartenance du lecteur : aucune autre équipe n'est lisible ici.
    const { rows } = await this.pool.query<MemberRow>(
      `SELECT ${PUBLIC_COLUMNS}, m.role, m.joined_at,
              EXISTS (SELECT 1 FROM follows f
                       WHERE f.follower_id = $1 AND f.followed_id = p.id) AS following,
              EXISTS (SELECT 1 FROM follows f
                       WHERE f.follower_id = p.id AND f.followed_id = $1) AS follows_me
         FROM team_members mine
         JOIN team_members m ON m.team_id = mine.team_id
         JOIN players p ON p.id = m.player_id
        WHERE mine.player_id = $1
          AND (p.id = $1 OR (${visibleAccountSql('p')} AND NOT (p.id = ANY($2::uuid[]))))
        ORDER BY m.role = 'captain' DESC, lower(p.username), p.id`,
      [viewerId, [...hiddenIds]],
    );
    return rows.map((row) => ({
      player: toPublicPlayer(row),
      role: row.role,
      joinedAt: row.joined_at,
      relation: { following: row.following, followsMe: row.follows_me },
    }));
  }

  async sportSchedule(teamId: string, weekStart: Date): Promise<TeamSportSchedule> {
    return toSchedule(await this.readSchedule(this.pool, teamId, weekStart));
  }

  async weeklyDistances(
    playerIds: readonly string[],
    sport: ActivityType,
    week: TeamWeek,
  ): Promise<TeamWeekDistance[]> {
    const ids = playerIds.filter(isUuid);
    if (ids.length === 0) return [];
    const totals = new Map(ids.map((playerId) => [playerId, { playerId, distanceMeters: 0, activityCount: 0 }]));

    // Sorties de ce sport commencées dans la semaine, quelle que soit leur date de réception.
    const { rows } = await this.pool.query<{ player_id: string; distance_meters: string; activity_count: number }>(
      `SELECT a.player_id, SUM(a.distance_meters) AS distance_meters, count(*)::int AS activity_count
         FROM activities a
        WHERE a.player_id = ANY($1::uuid[])
          AND a.activity_type = $2
          AND a.started_at >= $3 AND a.started_at < $4
        GROUP BY a.player_id`,
      [ids, sport, week.start, week.end],
    );
    for (const row of rows) {
      const total = totals.get(row.player_id);
      if (!total) continue;
      // SUM d'un INTEGER : bigint, lu en chaîne par node-postgres.
      total.distanceMeters = Number(row.distance_meters);
      total.activityCount = row.activity_count;
    }
    return [...totals.values()];
  }

  async listReceivedInvitations(
    inviteeId: string,
    hiddenIds: readonly string[],
    weekStart: Date,
    limit: number,
  ): Promise<ReceivedTeamInvitation[]> {
    if (!isUuid(inviteeId)) return [];
    const { rows } = await this.pool.query<InvitationRow & SummaryRow>(
      `SELECT i.id AS invitation_id, i.created_at AS invited_at,
              t.id AS team_id, t.name AS team_name,
              t.avatar_updated_at AS team_avatar_updated_at,
              ${memberCountSql('t.id')} AS member_count,
              ${currentSportSql('t.id', '$3')} AS team_sport,
              ${PUBLIC_COLUMNS}
         FROM team_invitations i
         JOIN teams t ON t.id = i.team_id
         JOIN players p ON p.id = i.inviter_id
        WHERE i.invitee_id = $1
          AND i.status = 'pending'
          AND t.closed_at IS NULL
          AND ${visibleAccountSql('p')}
          AND NOT (p.id = ANY($2::uuid[]))
        ORDER BY i.created_at DESC, i.id DESC
        LIMIT $4`,
      [inviteeId, [...hiddenIds], weekStart, limit],
    );
    return rows.map((row) => ({
      id: row.invitation_id,
      createdAt: row.invited_at,
      team: toSummary(row),
      inviter: toPublicPlayer(row),
    }));
  }

  async listSentInvitations(
    teamId: string,
    hiddenIds: readonly string[],
    limit: number,
  ): Promise<SentTeamInvitation[]> {
    if (!isUuid(teamId)) return [];
    const { rows } = await this.pool.query<InvitationRow>(
      `SELECT i.id AS invitation_id, i.created_at AS invited_at, ${PUBLIC_COLUMNS}
         FROM team_invitations i
         JOIN players p ON p.id = i.invitee_id
        WHERE i.team_id = $1
          AND i.status = 'pending'
          AND ${visibleAccountSql('p')}
          AND NOT (p.id = ANY($2::uuid[]))
        ORDER BY i.created_at DESC, i.id DESC
        LIMIT $3`,
      [teamId, [...hiddenIds], limit],
    );
    return rows.map((row) => ({ id: row.invitation_id, createdAt: row.invited_at, player: toPublicPlayer(row) }));
  }

  async searchOpponents(
    viewerId: string,
    query: string,
    weekStart: Date,
    limit: number,
    sort: 'name' | 'members' = 'name',
    offset = 0,
  ): Promise<TeamSummary[]> {
    if (!isUuid(viewerId)) return [];
    // `blocked` : joueurs qui ont un blocage, dans un sens ou l'autre, avec un membre de mon
    // équipe ; une équipe qui en compte un parmi ses membres actuels n'est pas proposée.
    const { rows } = await this.pool.query<SummaryRow>(
      `WITH mine AS (
         SELECT team_id FROM team_members WHERE player_id = $1
       ),
       my_members AS (
         SELECT m.player_id FROM team_members m JOIN mine ON m.team_id = mine.team_id
       ),
       blocked AS (
         SELECT b.blocked_id AS player_id FROM player_blocks b JOIN my_members o ON b.blocker_id = o.player_id
         UNION
         SELECT b.blocker_id FROM player_blocks b JOIN my_members o ON b.blocked_id = o.player_id
       )
       SELECT t.id AS team_id, t.name AS team_name,
              t.avatar_updated_at AS team_avatar_updated_at,
              ${memberCountSql('t.id')} AS member_count,
              ${currentSportSql('t.id', '$3')} AS team_sport
         FROM teams t
         JOIN mine ON t.id <> mine.team_id
        WHERE t.closed_at IS NULL
          AND t.name ILIKE $2
          AND NOT EXISTS (SELECT 1 FROM team_members theirs
                            JOIN blocked ON blocked.player_id = theirs.player_id
                           WHERE theirs.team_id = t.id)
        ORDER BY ${sort === 'members' ? 'member_count DESC, ' : ''}lower(t.name), t.id
        LIMIT $4 OFFSET $5`,
      [viewerId, likePattern(query), weekStart, limit, offset],
    );
    return rows.map(toSummary);
  }

  async standing(teamId: string, at: Date): Promise<TeamStanding> {
    if (!isUuid(teamId)) return { points: 0, rank: null, hasOpenDuel: false };
    const { rows } = await this.pool.query<{ points: number; rank: number | null; has_open_duel: boolean }>(
      `WITH own AS (
         SELECT COALESCE(SUM(points), 0)::int AS points FROM team_duel_points WHERE team_id = $1
       ),
       totals AS (
         SELECT t.id, COALESCE(SUM(tp.points), 0) AS points
           FROM teams t LEFT JOIN team_duel_points tp ON tp.team_id = t.id
          WHERE t.closed_at IS NULL
          GROUP BY t.id
       )
       SELECT own.points,
              CASE WHEN EXISTS (SELECT 1 FROM teams WHERE id = $1 AND closed_at IS NULL)
                   THEN 1 + (SELECT count(*) FROM totals WHERE totals.points > own.points)::int
              END AS rank,
              EXISTS (
                SELECT 1 FROM duels d
                 WHERE (d.challenger_team_id = $1 OR d.challenged_team_id = $1)
                   AND (d.status = 'active'
                        OR (d.status = 'preparing' AND d.pending_until > $2)
                        -- Une proposition reçue n'engage pas l'équipe défiée (#199).
                        OR (d.status = 'proposed' AND d.challenger_team_id = $1 AND d.pending_until > $2))
              ) AS has_open_duel
         FROM own`,
      [teamId, at],
    );
    const [row] = rows;
    return { points: row?.points ?? 0, rank: row?.rank ?? null, hasOpenDuel: row?.has_open_duel ?? false };
  }

  async rankTeams(query: {
    viewerId: string;
    hiddenIds: readonly string[];
    weekStart: Date;
    limit: number;
  }): Promise<TeamRankingEntry[]> {
    if (!isUuid(query.viewerId)) return [];
    // Visibilité : même prédicat que `isTeamVisibleTo`, appliqué à chaque équipe avant la limite.
    const { rows } = await this.pool.query<RankingRow>(
      `WITH viewer_team AS (
         SELECT team_id FROM team_members WHERE player_id = $1
       ),
       my_members AS (
         SELECT m.player_id FROM team_members m JOIN viewer_team v ON m.team_id = v.team_id
       ),
       blocked AS (
         SELECT b.blocked_id AS player_id FROM player_blocks b JOIN my_members o ON b.blocker_id = o.player_id
         UNION
         SELECT b.blocker_id FROM player_blocks b JOIN my_members o ON b.blocked_id = o.player_id
       ),
       ranked AS (
         SELECT totals.*, RANK() OVER (ORDER BY totals.points DESC)::int AS rank
           FROM (${TEAM_TOTALS_SQL}) totals
       )
       SELECT r.rank, r.points, r.wins, r.draws, r.losses,
              t.id AS team_id, t.name AS team_name,
              t.avatar_updated_at AS team_avatar_updated_at,
              ${memberCountSql('t.id')} AS member_count,
              ${currentSportSql('t.id', '$3')} AS team_sport
         FROM ranked r
         JOIN teams t ON t.id = r.id
        WHERE t.id = (SELECT team_id FROM viewer_team)
           OR (EXISTS (SELECT 1 FROM viewer_team)
               AND NOT EXISTS (SELECT 1 FROM team_members theirs
                                 JOIN blocked ON blocked.player_id = theirs.player_id
                                WHERE theirs.team_id = t.id))
           OR (NOT EXISTS (SELECT 1 FROM viewer_team)
               AND NOT EXISTS (SELECT 1 FROM team_members theirs
                                WHERE theirs.team_id = t.id AND theirs.player_id = ANY($2::uuid[])))
        ORDER BY r.points DESC, r.reached_at ASC NULLS LAST, t.id
        LIMIT $4`,
      [query.viewerId, [...query.hiddenIds], query.weekStart, query.limit],
    );
    return rows.map((row) => ({
      rank: row.rank,
      team: toSummary(row),
      points: row.points,
      wins: row.wins,
      draws: row.draws,
      losses: row.losses,
    }));
  }

  renameTeam(request: TeamCaptainAction & { name: string }): Promise<TeamProfileChangeResult> {
    return this.transaction<TeamProfileChangeResult>(async (client) => {
      const captain = await this.lockCaptainTeam(client, request.captainId);
      if (typeof captain === 'string') return { rollback: captain };
      if (captain.team.name === request.name) return { commit: captain.team };

      const availableAt = captain.team.nameChangedAt
        ? new Date(captain.team.nameChangedAt.getTime() + TEAM_PROFILE_CHANGE_COOLDOWN_MS)
        : null;
      if (availableAt && request.at.getTime() < availableAt.getTime()) {
        return { rollback: { refusal: 'name-cooldown', availableAt } };
      }

      const { rows } = await client.query<TeamRow>(
        `UPDATE teams AS t SET name = $2, name_changed_at = $3 WHERE id = $1 RETURNING ${TEAM_COLUMNS}`,
        [captain.team.id, request.name, request.at],
      );
      const [updated] = rows;
      if (!updated) throw new Error(`Équipe ${captain.team.id} disparue pendant le renommage`);
      return { commit: toTeam(updated) };
    });
  }

  saveTeamAvatar(request: TeamCaptainAction & { image: AvatarImage }): Promise<TeamProfileChangeResult> {
    return this.transaction<TeamProfileChangeResult>(async (client) => {
      const captain = await this.lockCaptainTeam(client, request.captainId);
      if (typeof captain === 'string') return { rollback: captain };

      const availableAt = captain.team.avatarChangedAt
        ? new Date(captain.team.avatarChangedAt.getTime() + TEAM_PROFILE_CHANGE_COOLDOWN_MS)
        : null;
      if (availableAt && request.at.getTime() < availableAt.getTime()) {
        return { rollback: { refusal: 'avatar-cooldown', availableAt } };
      }

      const { rows } = await client.query<TeamRow>(
        `UPDATE teams AS t
            SET avatar_image = $2, avatar_mime = $3, avatar_updated_at = $4, avatar_changed_at = $4
          WHERE id = $1
          RETURNING ${TEAM_COLUMNS}`,
        [captain.team.id, request.image.bytes, request.image.mime, request.at],
      );
      const [updated] = rows;
      if (!updated) throw new Error(`Équipe ${captain.team.id} disparue pendant l'enregistrement de la photo`);
      return { commit: toTeam(updated) };
    });
  }

  removeTeamAvatar(request: TeamCaptainAction): Promise<TeamProfileChangeResult> {
    return this.transaction<TeamProfileChangeResult>(async (client) => {
      const captain = await this.lockCaptainTeam(client, request.captainId);
      if (typeof captain === 'string') return { rollback: captain };

      const availableAt = captain.team.avatarChangedAt
        ? new Date(captain.team.avatarChangedAt.getTime() + TEAM_PROFILE_CHANGE_COOLDOWN_MS)
        : null;
      if (availableAt && request.at.getTime() < availableAt.getTime()) {
        return { rollback: { refusal: 'avatar-cooldown', availableAt } };
      }

      const { rows } = await client.query<TeamRow>(
        `UPDATE teams AS t
            SET avatar_image = NULL, avatar_mime = NULL, avatar_updated_at = NULL, avatar_changed_at = $2
          WHERE id = $1
          RETURNING ${TEAM_COLUMNS}`,
        [captain.team.id, request.at],
      );
      const [updated] = rows;
      if (!updated) throw new Error(`Équipe ${captain.team.id} disparue pendant le retrait de la photo`);
      return { commit: toTeam(updated) };
    });
  }

  create(team: NewTeam): Promise<TeamMembership | 'already-in-team'> {
    return this.transaction<TeamMembership | 'already-in-team'>(async (client) => {
      const { rows: teams } = await client.query<TeamRow>(
        `INSERT INTO teams AS t (name, created_at) VALUES ($1, $2) RETURNING ${TEAM_COLUMNS}`,
        [team.name, team.at],
      );
      const [created] = teams;
      if (!created) throw new Error("Création d'équipe sans ligne renvoyée");

      const { rows: members } = await client.query<{ joined_at: Date }>(
        `INSERT INTO team_members (player_id, team_id, role, joined_at)
         VALUES ($1, $2, 'captain', $3)
         ON CONFLICT (player_id) DO NOTHING
         RETURNING joined_at`,
        [team.captainId, created.team_id, team.at],
      );
      const [captain] = members;
      if (!captain) return { rollback: 'already-in-team' };

      await client.query(
        `INSERT INTO team_weekly_sports (team_id, effective_week, activity_type, chosen_by, chosen_at)
         VALUES ($1, ${utcDay('$2')}, $3, $4, $5)`,
        [created.team_id, team.week.start, team.sport, team.captainId, team.at],
      );
      return { commit: { team: toTeam(created), role: 'captain', joinedAt: captain.joined_at } };
    });
  }

  invite(request: TeamInvitationRequest): Promise<CreatedTeamInvitation | TeamInvitationRefusal> {
    return this.transaction<CreatedTeamInvitation | TeamInvitationRefusal>(async (client) => {
      const captain = await this.lockCaptainTeam(client, request.captainId);
      if (typeof captain === 'string') return { rollback: captain };
      // Le service a vérifié la cible avant : un identifiant invalide est une erreur de programmation.
      if (!isUuid(request.inviteeId)) throw new Error(`Joueur invité invalide : ${request.inviteeId}`);
      const teamId = captain.team.id;

      const { rows: states } = await client.query<{
        already_member: boolean;
        member_count: number;
        already_invited: boolean;
        pending_count: number;
      }>(
        `SELECT EXISTS (SELECT 1 FROM team_members WHERE team_id = $1 AND player_id = $2) AS already_member,
                ${memberCountSql('$1')} AS member_count,
                EXISTS (SELECT 1 FROM team_invitations
                         WHERE team_id = $1 AND invitee_id = $2 AND status = 'pending') AS already_invited,
                (SELECT count(*)::int FROM team_invitations
                  WHERE team_id = $1 AND status = 'pending') AS pending_count`,
        [teamId, request.inviteeId],
      );
      const [state] = states;
      if (!state) throw new Error("État de l'équipe illisible");
      if (state.already_member) return { rollback: 'already-member' };
      if (state.member_count >= TEAM_MAX_MEMBERS) return { rollback: 'team-full' };
      if (state.already_invited) return { rollback: 'already-invited' };
      // Toutes comptées, invités sanctionnés ou bloqués compris.
      if (state.pending_count >= TEAM_MAX_PENDING_INVITATIONS) return { rollback: 'too-many-invitations' };

      const { rows } = await client.query<InvitationRow>(
        `WITH created AS (
           INSERT INTO team_invitations (team_id, invitee_id, inviter_id, created_at)
           VALUES ($1, $2, $3, $4)
           RETURNING id, created_at, invitee_id
         )
         SELECT created.id AS invitation_id, created.created_at AS invited_at, ${PUBLIC_COLUMNS}
           FROM created
           JOIN players p ON p.id = created.invitee_id`,
        [teamId, request.inviteeId, request.captainId, request.at],
      );
      const [invitation] = rows;
      if (!invitation) throw new Error("Invitation d'équipe sans ligne renvoyée");
      return {
        commit: {
          invitation: {
            id: invitation.invitation_id,
            createdAt: invitation.invited_at,
            player: toPublicPlayer(invitation),
          },
          teamName: captain.team.name,
        },
      };
    });
  }

  cancelInvitation(
    request: TeamCaptainAction & { invitationId: string },
  ): Promise<'cancelled' | CaptainRefusal | 'not-found'> {
    return this.transaction<'cancelled' | CaptainRefusal | 'not-found'>(async (client) => {
      const captain = await this.lockCaptainTeam(client, request.captainId);
      if (typeof captain === 'string') return { rollback: captain };
      if (!isUuid(request.invitationId)) return { rollback: 'not-found' };

      const { rowCount } = await client.query(
        `UPDATE team_invitations SET status = 'cancelled', responded_at = $3
          WHERE id = $1 AND team_id = $2 AND status = 'pending'`,
        [request.invitationId, captain.team.id, request.at],
      );
      return rowCount ? { commit: 'cancelled' } : { rollback: 'not-found' };
    });
  }

  acceptInvitation(
    answer: TeamInvitationAnswer,
  ): Promise<TeamMembership | 'not-found' | 'already-in-team' | 'team-full'> {
    type Result = TeamMembership | 'not-found' | 'already-in-team' | 'team-full';
    return this.transaction<Result>(async (client) => {
      if (!isUuid(answer.invitationId) || !isUuid(answer.inviteeId)) return { rollback: 'not-found' };

      // Lecture sans verrou de l'invitation : la verrouiller avant d'insérer le membre ferait
      // s'attendre mutuellement deux acceptations simultanées du même joueur (chacune annule
      // les autres invitations de celui-ci).
      const { rows: targets } = await client.query<{ team_id: string }>(
        'SELECT team_id FROM team_invitations WHERE id = $1 AND invitee_id = $2',
        [answer.invitationId, answer.inviteeId],
      );
      const [target] = targets;
      if (!target) return { rollback: 'not-found' };

      const team = await this.lockTeam(client, target.team_id);
      // Relecture sous le verrou, en une seule requête donc un seul instantané : une acceptation
      // simultanée qui l'emporte insère le membre et annule cette invitation dans la même
      // transaction. Lus séparément, l'invitation pouvait sembler annulée (404) alors que le
      // joueur était déjà membre (409 attendu). L'invitation suit le filtre de la boîte de réception.
      const { rows: states } = await client.query<{
        in_team: boolean;
        pending: boolean;
        member_count: number;
      }>(
        `SELECT EXISTS (SELECT 1 FROM team_members WHERE player_id = $2) AS in_team,
                EXISTS (
                  SELECT 1
                    FROM team_invitations i
                    JOIN players p ON p.id = i.inviter_id
                   WHERE i.id = $3
                     AND i.status = 'pending'
                     AND ${visibleAccountSql('p')}
                     AND NOT (p.id = ANY($4::uuid[]))
                ) AS pending,
                ${memberCountSql('$1')} AS member_count`,
        [target.team_id, answer.inviteeId, answer.invitationId, [...answer.hiddenIds]],
      );
      const [state] = states;
      if (!state) throw new Error("État de l'équipe illisible");
      if (state.in_team) return { rollback: 'already-in-team' };
      if (!team || team.closedAt !== null || !state.pending) return { rollback: 'not-found' };
      if (state.member_count >= TEAM_MAX_MEMBERS) return { rollback: 'team-full' };

      const { rows: members } = await client.query<{ joined_at: Date }>(
        `INSERT INTO team_members (player_id, team_id, role, joined_at)
         VALUES ($1, $2, 'member', $3)
         ON CONFLICT (player_id) DO NOTHING
         RETURNING joined_at`,
        [answer.inviteeId, team.id, answer.at],
      );
      const [member] = members;
      // Une acceptation simultanée d'une autre équipe l'a emporté.
      if (!member) return { rollback: 'already-in-team' };

      const { rowCount: accepted } = await client.query(
        `UPDATE team_invitations SET status = 'accepted', responded_at = $2
          WHERE id = $1 AND status = 'pending'`,
        [answer.invitationId, answer.at],
      );
      // Refusée entre-temps : le refus ne prend pas le verrou de l'équipe.
      if (!accepted) return { rollback: 'not-found' };

      // Ses autres invitations sont devenues sans objet.
      await client.query(
        `UPDATE team_invitations SET status = 'cancelled', responded_at = $2
          WHERE invitee_id = $1 AND status = 'pending'`,
        [answer.inviteeId, answer.at],
      );
      return { commit: { team, role: 'member', joinedAt: member.joined_at } };
    });
  }

  async declineInvitation(answer: TeamInvitationAnswer): Promise<'declined' | 'not-found'> {
    if (!isUuid(answer.invitationId) || !isUuid(answer.inviteeId)) return 'not-found';
    // Mise à jour conditionnelle, sans verrou d'équipe : même filtre que l'acceptation.
    const { rowCount } = await this.pool.query(
      `UPDATE team_invitations i
          SET status = 'declined', responded_at = $3
        WHERE i.id = $1
          AND i.invitee_id = $2
          AND i.status = 'pending'
          AND NOT (i.inviter_id = ANY($4::uuid[]))
          AND EXISTS (SELECT 1 FROM teams t WHERE t.id = i.team_id AND t.closed_at IS NULL)
          AND EXISTS (SELECT 1 FROM players p WHERE p.id = i.inviter_id AND ${visibleAccountSql('p')})`,
      [answer.invitationId, answer.inviteeId, answer.at, [...answer.hiddenIds]],
    );
    return rowCount ? 'declined' : 'not-found';
  }

  transferCaptaincy(
    request: TeamCaptainAction & { newCaptainId: string },
  ): Promise<'transferred' | CaptainRefusal | 'not-member'> {
    return this.transaction<'transferred' | CaptainRefusal | 'not-member'>(async (client) => {
      const captain = await this.lockCaptainTeam(client, request.captainId);
      if (typeof captain === 'string') return { rollback: captain };
      if (!(await this.isVisibleMember(client, captain.team.id, request.newCaptainId))) {
        return { rollback: 'not-member' };
      }

      // Rétrograder avant de promouvoir : l'index unique n'admet qu'un capitaine à la fois.
      await client.query(`UPDATE team_members SET role = 'member' WHERE player_id = $1`, [request.captainId]);
      await client.query(`UPDATE team_members SET role = 'captain' WHERE player_id = $1`, [request.newCaptainId]);
      return { commit: 'transferred' };
    });
  }

  removeMember(
    request: TeamCaptainAction & { memberId: string },
  ): Promise<'removed' | CaptainRefusal | 'not-member'> {
    return this.transaction<'removed' | CaptainRefusal | 'not-member'>(async (client) => {
      const captain = await this.lockCaptainTeam(client, request.captainId);
      if (typeof captain === 'string') return { rollback: captain };
      const teamId = captain.team.id;
      if (!(await this.isVisibleMember(client, teamId, request.memberId))) return { rollback: 'not-member' };

      await client.query('DELETE FROM team_members WHERE player_id = $1 AND team_id = $2', [request.memberId, teamId]);
      await this.releaseOpenDuels(client, teamId, request.memberId, null);
      return { commit: 'removed' };
    });
  }

  leave(request: { playerId: string; at: Date }): Promise<'left' | 'closed' | 'no-team'> {
    return this.transaction<'left' | 'closed' | 'no-team'>(async (client) => {
      const membership = await this.lockMembership(client, request.playerId);
      if (!membership) return { rollback: 'no-team' };
      const teamId = membership.team.id;

      await client.query('DELETE FROM team_members WHERE player_id = $1 AND team_id = $2', [request.playerId, teamId]);

      // Successeur : le membre non sanctionné le plus ancien, sinon le plus ancien.
      const { rows: successors } = await client.query<{ player_id: string }>(
        `SELECT m.player_id
           FROM team_members m
           JOIN players p ON p.id = m.player_id
          WHERE m.team_id = $1
          ORDER BY ${restrictedAccountSql('p')}, m.joined_at, m.player_id
          LIMIT 1`,
        [teamId],
      );
      const [successor] = successors;
      if (successor) {
        if (membership.role === 'captain') {
          await client.query(`UPDATE team_members SET role = 'captain' WHERE player_id = $1`, [successor.player_id]);
        }
        await this.releaseOpenDuels(client, teamId, request.playerId, null);
        return { commit: 'left' };
      }

      // Dernier membre : l'équipe ferme et n'est jamais rouverte.
      await client.query('UPDATE teams SET closed_at = $2 WHERE id = $1', [teamId, request.at]);
      await client.query(
        `UPDATE team_invitations SET status = 'cancelled', responded_at = $2
          WHERE team_id = $1 AND status = 'pending'`,
        [teamId, request.at],
      );
      await this.releaseOpenDuels(client, teamId, request.playerId, request.at);
      return { commit: 'closed' };
    });
  }

  scheduleSport(choice: TeamSportChoice): Promise<TeamSportSchedule | CaptainRefusal> {
    return this.transaction<TeamSportSchedule | CaptainRefusal>(async (client) => {
      const captain = await this.lockCaptainTeam(client, choice.captainId);
      if (typeof captain === 'string') return { rollback: captain };
      const teamId = captain.team.id;

      const { current } = await this.readSchedule(client, teamId, choice.week.start);
      if (current.sport === choice.sport) {
        // Retour au sport en cours : plus de changement programmé.
        await client.query(
          `DELETE FROM team_weekly_sports WHERE team_id = $1 AND effective_week > ${utcDay('$2')}`,
          [teamId, current.starts_at],
        );
      } else {
        // Plusieurs changements dans la semaine : le dernier l'emporte.
        await client.query(
          `INSERT INTO team_weekly_sports (team_id, effective_week, activity_type, chosen_by, chosen_at)
           VALUES ($1, ${utcDay('$2')}, $3, $4, $5)
           ON CONFLICT (team_id, effective_week) DO UPDATE
             SET activity_type = EXCLUDED.activity_type,
                 chosen_by = EXCLUDED.chosen_by,
                 chosen_at = EXCLUDED.chosen_at`,
          [teamId, choice.week.end, choice.sport, choice.captainId, choice.at],
        );
      }
      return { commit: toSchedule(await this.readSchedule(client, teamId, choice.week.start)) };
    });
  }

  /**
   * Choix en vigueur la semaine `weekStart` et le suivant : le dernier choix commencé (sinon le
   * premier), puis la ligne d'après. Deux lignes au plus, lues par la clé primaire.
   */
  private async readSchedule(
    db: Db,
    teamId: string,
    weekStart: Date,
  ): Promise<{ current: ScheduleRow; next: ScheduleRow | null }> {
    if (!isUuid(teamId)) throw new Error(`Équipe invalide : ${teamId}`);
    const { rows } = await db.query<ScheduleRow>(
      `WITH current_week AS (
         SELECT COALESCE(
                  (SELECT max(effective_week) FROM team_weekly_sports
                    WHERE team_id = $1 AND effective_week <= ${utcDay('$2')}),
                  (SELECT min(effective_week) FROM team_weekly_sports WHERE team_id = $1)
                ) AS week
       )
       SELECT s.activity_type AS sport, s.effective_week::timestamp AT TIME ZONE 'UTC' AS starts_at
         FROM current_week c
         JOIN team_weekly_sports s ON s.team_id = $1 AND s.effective_week >= c.week
        ORDER BY s.effective_week
        LIMIT 2`,
      [teamId, weekStart],
    );
    const [current, next] = rows;
    if (!current) throw new Error(`Sport de la semaine introuvable pour l'équipe ${teamId}`);
    return { current, next: next ?? null };
  }

  /**
   * Une équipe est visible si elle est celle du lecteur, si aucune paire entre membres des deux
   * équipes n'est bloquée, ou si le lecteur n'a pas d'équipe et aucun de ses blocages n'en est membre.
   * La branche entre équipes est le même prédicat que `searchOpponents`.
   */
  private async isTeamVisibleTo(
    teamId: string,
    viewerId: string,
    hiddenIds: readonly string[],
  ): Promise<boolean> {
    const { rows } = await this.pool.query<{ visible: boolean }>(
      `WITH viewer_team AS (
         SELECT team_id FROM team_members WHERE player_id = $2
       )
       SELECT EXISTS (
         SELECT 1 FROM teams t
          WHERE t.id = $1 AND (
            t.id = (SELECT team_id FROM viewer_team)
            OR (
              EXISTS (SELECT 1 FROM viewer_team)
              AND NOT EXISTS (
                SELECT 1 FROM team_members theirs
                 WHERE theirs.team_id = t.id
                   AND EXISTS (
                     SELECT 1 FROM team_members mine
                      WHERE mine.team_id = (SELECT team_id FROM viewer_team)
                        AND EXISTS (
                          SELECT 1 FROM player_blocks b
                           WHERE (b.blocker_id = mine.player_id AND b.blocked_id = theirs.player_id)
                              OR (b.blocked_id = mine.player_id AND b.blocker_id = theirs.player_id)
                        )
                   )
              )
            )
            OR (
              NOT EXISTS (SELECT 1 FROM viewer_team)
              AND NOT EXISTS (
                SELECT 1 FROM team_members theirs
                 WHERE theirs.team_id = t.id AND theirs.player_id = ANY($3::uuid[])
              )
            )
          )
       ) AS visible`,
      [teamId, viewerId, [...hiddenIds]],
    );
    return rows[0]?.visible === true;
  }

  /** Verrou de l'équipe, par lequel commence toute écriture qui la concerne. */
  private async lockTeam(client: PoolClient, teamId: string): Promise<Team | null> {
    const { rows } = await client.query<TeamRow>(`SELECT ${TEAM_COLUMNS} FROM teams t WHERE t.id = $1 FOR UPDATE`, [
      teamId,
    ]);
    const [row] = rows;
    return row ? toTeam(row) : null;
  }

  /**
   * Verrouille l'équipe actuelle du joueur, puis relit son appartenance sous ce verrou : un
   * départ, un retrait ou un transfert simultané a pu la changer. `null` : plus d'équipe.
   */
  private async lockMembership(client: PoolClient, playerId: string): Promise<TeamMembership | null> {
    if (!isUuid(playerId)) return null;
    const { rows: teams } = await client.query<TeamRow>(
      `SELECT ${TEAM_COLUMNS}
         FROM teams t
        WHERE t.id = (SELECT team_id FROM team_members WHERE player_id = $1)
          FOR UPDATE`,
      [playerId],
    );
    const [team] = teams;
    if (!team || team.team_closed_at !== null) return null;

    const { rows: members } = await client.query<{ role: TeamRole; joined_at: Date }>(
      'SELECT role, joined_at FROM team_members WHERE player_id = $1 AND team_id = $2',
      [playerId, team.team_id],
    );
    const [member] = members;
    return member ? { team: toTeam(team), role: member.role, joinedAt: member.joined_at } : null;
  }

  /** Actions du capitaine : son équipe verrouillée, ou le refus relu sous le verrou. */
  private async lockCaptainTeam(client: PoolClient, captainId: string): Promise<TeamMembership | CaptainRefusal> {
    const membership = await this.lockMembership(client, captainId);
    if (!membership) return 'no-team';
    return membership.role === 'captain' ? membership : 'not-captain';
  }

  /** Membre actuel non sanctionné de l'équipe, hors capitaine. */
  private async isVisibleMember(client: PoolClient, teamId: string, playerId: string): Promise<boolean> {
    if (!isUuid(playerId)) return false;
    const { rowCount } = await client.query(
      `SELECT 1
         FROM team_members m
         JOIN players p ON p.id = m.player_id
        WHERE m.team_id = $1 AND m.player_id = $2 AND m.role = 'member' AND ${visibleAccountSql('p')}`,
      [teamId, playerId],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Duels de l'équipe qui n'ont pas démarré (`proposed`, `preparing`), verrouillés par `id`
   * croissant : le joueur parti ou retiré y perd sa sélection, donc sa confirmation, et la
   * fermeture de l'équipe (`closedAt`) les annule. Un duel `active` garde sa liste figée. Une
   * échéance déjà dépassée reste l'heure de fin : le duel était présenté annulé depuis.
   */
  private async releaseOpenDuels(
    client: PoolClient,
    teamId: string,
    playerId: string,
    closedAt: Date | null,
  ): Promise<void> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM duels
        WHERE (challenger_team_id = $1 OR challenged_team_id = $1)
          AND status IN ('proposed', 'preparing')
        ORDER BY id
          FOR UPDATE`,
      [teamId],
    );
    if (rows.length === 0) return;
    const duelIds = rows.map((row) => row.id);

    await client.query('DELETE FROM duel_participants WHERE player_id = $1 AND duel_id = ANY($2::uuid[])', [
      playerId,
      duelIds,
    ]);
    if (closedAt) {
      await client.query(
        `UPDATE duels SET status = 'cancelled', finished_at = LEAST(pending_until, $2)
          WHERE id = ANY($1::uuid[])`,
        [duelIds, closedAt],
      );
    }
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<Outcome<T>>): Promise<T> {
    const client = await this.pool.connect();
    let discardClient = false;
    try {
      await client.query('BEGIN');
      const outcome = await work(client);
      if ('commit' in outcome) {
        await client.query('COMMIT');
        return outcome.commit;
      }
      await client.query('ROLLBACK');
      return outcome.rollback;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discardClient = true;
      }
      throw error;
    } finally {
      client.release(discardClient);
    }
  }
}
