import type {
  FastifyContextConfig,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  onRequestHookHandler,
  preHandlerHookHandler,
} from 'fastify';
import { z } from 'zod';
import { ACTIVITY_TYPES } from '../../core/entities/activity.js';
import type { PublicPlayer } from '../../core/entities/player.js';
import {
  isValidTeamName,
  teamAvatarPath,
  TEAM_MAX_MEMBERS,
  TEAM_MAX_PENDING_INVITATIONS,
  TEAM_NAME_MAX_LENGTH,
  TEAM_NAME_MIN_LENGTH,
  TEAM_RANKING_MAX_LIMIT,
  TEAM_SEARCH_MAX_LENGTH,
  TEAM_SEARCH_MIN_LENGTH,
  type TeamSportSchedule,
} from '../../core/entities/team.js';
import type {
  ReceivedTeamInvitation,
  SentTeamInvitation,
  TeamStanding,
  TeamSummary,
} from '../../core/ports/teamRepository.js';
import { AVATAR_MAX_BYTES, InvalidAvatarError } from '../../core/services/avatarService.js';
import {
  TeamActionError,
  TeamProfileCooldownError,
  type MyTeamView,
  type TeamLeaderboardView,
  type TeamPublicProfile,
  type TeamRankingView,
  type TeamRefusal,
  type TeamService,
} from '../../core/services/teamService.js';

// Schémas du contrat (docs/api-reference.md, « Schémas Zod »).
const identifier = z.string().uuid().transform((value) => value.toLowerCase());
const sport = z.enum(ACTIVITY_TYPES);

const createTeamBody = z.strictObject({ name: z.string().trim().refine(isValidTeamName), sport });
const teamNameBody = z.strictObject({ name: z.string().trim().refine(isValidTeamName) });
const teamAvatarBody = z.strictObject({
  image: z.string({ error: "L'image est obligatoire." }).max(400_000, `Image trop lourde (${AVATAR_MAX_BYTES / 1024} Ko maximum).`),
});
const teamParams = z.object({ teamId: identifier });
const teamSportBody = z.strictObject({ sport });
// Invitation et transfert du rôle ; son propre identifiant donne ensuite le même 400.
const playerBody = z.strictObject({ playerId: identifier });
const invitationParams = z.object({ invitationId: identifier });
const memberParams = z.object({ playerId: identifier });
const teamSearchQuery = z.object({
  search: z.string().trim().min(TEAM_SEARCH_MIN_LENGTH).max(TEAM_SEARCH_MAX_LENGTH).optional(),
  sort: z.enum(['name', 'members']).default('name'),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});
const teamRankingQuery = z.object({
  limit: z.coerce.number().int().min(1).max(TEAM_RANKING_MAX_LIMIT).default(TEAM_RANKING_MAX_LIMIT),
});

const INVALID_TEAM = `Nom d’équipe (${TEAM_NAME_MIN_LENGTH} à ${TEAM_NAME_MAX_LENGTH} caractères) ou sport invalide.`;
const INVALID_SPORT = 'Sport invalide.';
const INVALID_PLAYER = 'Identifiant du joueur invalide.';
const INVALID_INVITATION = 'Identifiant d’invitation invalide.';
const INVALID_SEARCH = `La recherche doit contenir de ${TEAM_SEARCH_MIN_LENGTH} à ${TEAM_SEARCH_MAX_LENGTH} caractères.`;
const INVALID_TEAM_ID = 'Identifiant d’équipe invalide.';
const TEAM_NOT_FOUND = { error: 'Équipe introuvable.' };
const TEAM_AVATAR_NOT_FOUND = { error: 'Photo d’équipe introuvable.' };

/** Corps d'erreur du contrat : le `code` précède le message quand l'erreur en a un. */
export interface TeamErrorReply {
  status: number;
  body: { code?: string; error: string };
}

/**
 * Refus du service et leur réponse (tableau « Codes d'erreur » du contrat). `NO_TEAM` et
 * `NOT_CAPTAIN` servent aussi aux routes des duels.
 */
export const TEAM_REFUSAL_REPLIES: Readonly<Record<TeamRefusal, TeamErrorReply>> = {
  'unknown-account': { status: 401, body: { error: 'Authentification requise' } },
  'invalid-player': { status: 400, body: { error: INVALID_PLAYER } },
  'invalid-team-name': { status: 400, body: { error: INVALID_TEAM } },
  'no-team': { status: 404, body: { code: 'NO_TEAM', error: 'Tu ne fais partie d’aucune équipe.' } },
  'not-captain': { status: 403, body: { code: 'NOT_CAPTAIN', error: 'Action réservée au capitaine.' } },
  'already-in-team': {
    status: 409,
    body: { code: 'ALREADY_IN_TEAM', error: 'Tu fais déjà partie d’une équipe.' },
  },
  'player-not-found': { status: 404, body: { error: 'Joueur introuvable.' } },
  'private-account': {
    status: 403,
    body: {
      code: 'PRIVATE_ACCOUNT',
      error: 'Ce compte est privé : seuls ses amis réciproques peuvent l’inviter.',
    },
  },
  'already-member': {
    status: 409,
    body: { code: 'ALREADY_MEMBER', error: 'Ce joueur fait déjà partie de ton équipe.' },
  },
  'team-full': {
    status: 409,
    body: { code: 'TEAM_FULL', error: `L’équipe est complète (${TEAM_MAX_MEMBERS} membres au plus).` },
  },
  'already-invited': {
    status: 409,
    body: { code: 'ALREADY_INVITED', error: 'Ce joueur a déjà une invitation en attente de ton équipe.' },
  },
  'too-many-invitations': {
    status: 409,
    body: {
      code: 'TOO_MANY_INVITATIONS',
      error: `Ton équipe a déjà ${TEAM_MAX_PENDING_INVITATIONS} invitations en attente.`,
    },
  },
  'invitation-not-found': { status: 404, body: { error: 'Invitation introuvable.' } },
};

/**
 * `Cache-Control: no-store` sur toutes les réponses, erreurs comprises : crochet `onRequest`,
 * qui précède `authenticate` et le limiteur.
 */
export const noStore: onRequestHookHandler = (_req, reply, done) => {
  reply.header('Cache-Control', 'no-store');
  done();
};

/**
 * Débit par joueur, compté après `authenticate` (`hook: 'preHandler'`) et séparément pour
 * chaque route. Au-delà : `429` avec le corps du limiteur.
 */
export function perPlayerLimit(max: number, timeWindow: '1 minute' | '1 hour'): FastifyContextConfig {
  return {
    rateLimit: {
      hook: 'preHandler',
      keyGenerator: (req: FastifyRequest) => req.user.sub,
      max,
      timeWindow,
    },
  };
}

/** Joueur : les champs publics recopiés un par un, jamais tout l'objet du dépôt. */
export function teamPlayerResponse(player: PublicPlayer) {
  return {
    id: player.id,
    username: player.username,
    level: player.level,
    experience: player.experience,
    createdAt: player.createdAt.toISOString(),
    avatarUrl: player.avatarUrl ?? null,
    practicedSport: player.practicedSport ?? null,
    accountVisibility: player.accountVisibility ?? 'public',
    equippedFrame: player.equippedFrame ?? null,
  };
}

export function teamSummaryResponse(team: TeamSummary) {
  return { id: team.id, name: team.name, avatarUrl: team.avatarUrl, memberCount: team.memberCount, sport: team.sport };
}

/** Points d'équipe (#199), recopiés champ par champ. */
function standingFields(standing: TeamStanding) {
  return { points: standing.points, rank: standing.rank, hasOpenDuel: standing.hasOpenDuel };
}

function teamProfileResponse(team: TeamPublicProfile) {
  return {
    id: team.id,
    name: team.name,
    avatarUrl: team.avatarUrl,
    createdAt: team.createdAt.toISOString(),
    memberCount: team.memberCount,
    sport: team.sport,
    ...standingFields(team.standing),
  };
}

function teamRankingResponse(view: TeamRankingView) {
  return {
    teams: view.teams.map((entry) => ({
      rank: entry.rank,
      team: teamSummaryResponse(entry.team),
      points: entry.points,
      wins: entry.wins,
      draws: entry.draws,
      losses: entry.losses,
    })),
    me: view.me && { rank: view.me.rank, points: view.me.points },
  };
}

function sportScheduleResponse(schedule: TeamSportSchedule) {
  return {
    current: schedule.current,
    next: schedule.next
      ? { sport: schedule.next.sport, startsAt: schedule.next.startsAt.toISOString() }
      : null,
  };
}

function myTeamResponse(view: MyTeamView) {
  return {
    id: view.team.id,
    name: view.team.name,
    avatarUrl: teamAvatarPath(view.team.id, view.team.avatarUpdatedAt),
    createdAt: view.team.createdAt.toISOString(),
    myRole: view.myRole,
    nameEditableAt: view.nameEditableAt?.toISOString() ?? null,
    avatarEditableAt: view.avatarEditableAt?.toISOString() ?? null,
    maxMembers: TEAM_MAX_MEMBERS,
    sport: sportScheduleResponse(view.sport),
    ...standingFields(view.standing),
    members: view.members.map((member) => ({
      player: teamPlayerResponse(member.player),
      role: member.role,
      joinedAt: member.joinedAt.toISOString(),
      isMe: member.isMe,
    })),
  };
}

function leaderboardResponse(view: TeamLeaderboardView) {
  return {
    week: { start: view.week.start.toISOString(), end: view.week.end.toISOString() },
    sport: view.sport,
    entries: view.entries.map((entry) => ({
      rank: entry.rank,
      isMe: entry.isMe,
      player: teamPlayerResponse(entry.player),
      role: entry.role,
      distanceMeters: entry.distanceMeters,
      activityCount: entry.activityCount,
    })),
    // « Distance privée » : ni rang, ni distance, ni nombre de sorties.
    unranked: view.unranked.map((member) => ({
      player: teamPlayerResponse(member.player),
      role: member.role,
    })),
  };
}

function sentInvitationResponse(invitation: SentTeamInvitation) {
  return {
    id: invitation.id,
    createdAt: invitation.createdAt.toISOString(),
    player: teamPlayerResponse(invitation.player),
  };
}

function receivedInvitationResponse(invitation: ReceivedTeamInvitation) {
  return {
    id: invitation.id,
    createdAt: invitation.createdAt.toISOString(),
    team: teamSummaryResponse(invitation.team),
    inviter: teamPlayerResponse(invitation.inviter),
  };
}

/** Traduit un refus du service ; toute autre erreur remonte (500). */
function sendRefusal(reply: FastifyReply, error: unknown) {
  if (error instanceof TeamProfileCooldownError) {
    return reply.code(409).send({
      code: 'TEAM_PROFILE_COOLDOWN',
      field: error.field,
      availableAt: error.availableAt.toISOString(),
      error: `Ce champ sera modifiable à partir du ${error.availableAt.toISOString()}.`,
    });
  }
  if (error instanceof InvalidAvatarError) return reply.code(400).send({ error: error.message });
  if (!(error instanceof TeamActionError)) throw error;
  const { status, body } = TEAM_REFUSAL_REPLIES[error.refusal];
  return reply.code(status).send(body);
}

/**
 * Équipes, invitations et classement hebdomadaire (#150), contrat dans docs/api-reference.md
 * (« Équipes et duels »). Le joueur est toujours celui du jeton, et l'équipe la sienne.
 */
export function registerTeamRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  teams: TeamService,
): void {
  const readOptions = { onRequest: noStore, preHandler: authenticate };
  const limitedOptions = (max: number, timeWindow: '1 minute' | '1 hour') => ({
    ...readOptions,
    config: perPlayerLimit(max, timeWindow),
  });

  app.get('/api/teams/me', readOptions, async (req) => {
    const team = await teams.myTeam(req.user.sub);
    return { team: team ? myTeamResponse(team) : null };
  });

  // Classement général par points d'équipe (#199) : avant `/api/teams/:teamId` pour la lecture,
  // Fastify préférant de toute façon la route statique.
  app.get('/api/teams/leaderboard', limitedOptions(30, '1 minute'), async (req, reply) => {
    const query = teamRankingQuery.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: 'Limite invalide.' });
    return teamRankingResponse(await teams.teamRanking(req.user.sub, query.data.limit));
  });

  app.get('/api/teams/:teamId', readOptions, async (req, reply) => {
    const params = teamParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_TEAM_ID });
    const team = await teams.publicProfile(req.user.sub, params.data.teamId);
    if (!team) return reply.code(404).send(TEAM_NOT_FOUND);
    return { team: teamProfileResponse(team) };
  });

  app.get('/api/teams/:teamId/avatar', readOptions, async (req, reply) => {
    const params = teamParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_TEAM_ID });
    const image = await teams.publicAvatar(req.user.sub, params.data.teamId);
    if (!image) return reply.code(404).send(TEAM_AVATAR_NOT_FOUND);
    return reply
      .header('Content-Type', image.mime)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'")
      .send(image.bytes);
  });

  app.put('/api/teams/me/name', limitedOptions(30, '1 minute'), async (req, reply) => {
    const body = teamNameBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_TEAM });
    try {
      return { team: myTeamResponse(await teams.renameTeam(req.user.sub, body.data.name)) };
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.put(
    '/api/teams/me/avatar',
    { ...limitedOptions(20, '1 minute'), bodyLimit: 512 * 1024 },
    async (req, reply) => {
      const body = teamAvatarBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? 'Image invalide.' });
      try {
        return { team: myTeamResponse(await teams.uploadTeamAvatar(req.user.sub, body.data.image)) };
      } catch (error) {
        return sendRefusal(reply, error);
      }
    },
  );

  app.delete('/api/teams/me/avatar', limitedOptions(20, '1 minute'), async (req, reply) => {
    try {
      return { team: myTeamResponse(await teams.removeTeamAvatar(req.user.sub)) };
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.post('/api/teams', limitedOptions(5, '1 hour'), async (req, reply) => {
    const body = createTeamBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_TEAM });
    try {
      const team = await teams.create(req.user.sub, body.data.name, body.data.sport);
      return reply.code(201).send({ team: myTeamResponse(team) });
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.get('/api/teams/me/leaderboard', readOptions, async (req, reply) => {
    try {
      return leaderboardResponse(await teams.leaderboard(req.user.sub));
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.put('/api/teams/me/sport', limitedOptions(30, '1 minute'), async (req, reply) => {
    const body = teamSportBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_SPORT });
    try {
      return { sport: sportScheduleResponse(await teams.scheduleSport(req.user.sub, body.data.sport)) };
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.get('/api/teams/me/invitations', readOptions, async (req, reply) => {
    try {
      const invitations = await teams.sentInvitations(req.user.sub);
      return { invitations: invitations.map(sentInvitationResponse) };
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.post('/api/teams/me/invitations', limitedOptions(30, '1 hour'), async (req, reply) => {
    const body = playerBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_PLAYER });
    try {
      const invitation = await teams.invite(req.user.sub, body.data.playerId);
      return reply.code(201).send({ invitation: sentInvitationResponse(invitation) });
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.delete('/api/teams/me/invitations/:invitationId', limitedOptions(30, '1 minute'), async (req, reply) => {
    const params = invitationParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_INVITATION });
    try {
      await teams.cancelInvitation(req.user.sub, params.data.invitationId);
      return reply.code(204).send();
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.get('/api/teams/invitations', readOptions, async (req) => {
    const invitations = await teams.receivedInvitations(req.user.sub);
    return { invitations: invitations.map(receivedInvitationResponse) };
  });

  app.post(
    '/api/teams/invitations/:invitationId/accept',
    limitedOptions(30, '1 minute'),
    async (req, reply) => {
      const params = invitationParams.safeParse(req.params);
      if (!params.success) return reply.code(400).send({ error: INVALID_INVITATION });
      try {
        const team = await teams.acceptInvitation(req.user.sub, params.data.invitationId);
        return { team: myTeamResponse(team) };
      } catch (error) {
        return sendRefusal(reply, error);
      }
    },
  );

  app.post(
    '/api/teams/invitations/:invitationId/decline',
    limitedOptions(30, '1 minute'),
    async (req, reply) => {
      const params = invitationParams.safeParse(req.params);
      if (!params.success) return reply.code(400).send({ error: INVALID_INVITATION });
      try {
        await teams.declineInvitation(req.user.sub, params.data.invitationId);
        return reply.code(204).send();
      } catch (error) {
        return sendRefusal(reply, error);
      }
    },
  );

  app.put('/api/teams/me/captain', limitedOptions(30, '1 minute'), async (req, reply) => {
    const body = playerBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_PLAYER });
    try {
      await teams.transferCaptaincy(req.user.sub, body.data.playerId);
      return reply.code(204).send();
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.delete('/api/teams/me/members/:playerId', limitedOptions(30, '1 minute'), async (req, reply) => {
    const params = memberParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_PLAYER });
    try {
      await teams.removeMember(req.user.sub, params.data.playerId);
      return reply.code(204).send();
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.delete('/api/teams/me/membership', limitedOptions(30, '1 minute'), async (req, reply) => {
    try {
      await teams.leave(req.user.sub);
      return reply.code(204).send();
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.get('/api/teams', limitedOptions(30, '1 minute'), async (req, reply) => {
    const query = teamSearchQuery.safeParse(req.query);
    if (!query.success) {
      const error = query.error.issues[0]?.path[0] === 'search'
        ? INVALID_SEARCH
        : 'Tri ou page invalide.';
      return reply.code(400).send({ error });
    }
    try {
      const { search = '', sort, page } = query.data;
      const found = await teams.searchOpponents(req.user.sub, search, sort, page);
      return { teams: found.teams.map(teamSummaryResponse), hasMore: found.hasMore };
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });
}
