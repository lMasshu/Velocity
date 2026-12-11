import type { FastifyInstance, FastifyReply, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { ACTIVITY_TYPES } from '../../core/entities/activity.js';
import { DUEL_MAX_PARTICIPANTS, DUEL_MIN_PARTICIPANTS } from '../../core/entities/duel.js';
import { duelParticipantAlias, duelWinnerTeamId, opposingSide } from '../../core/services/duelRules.js';
import {
  DuelActionError,
  type DuelDetailView,
  type DuelRefusal,
  type DuelService,
  type DuelView,
} from '../../core/services/duelService.js';
import {
  noStore,
  perPlayerLimit,
  TEAM_REFUSAL_REPLIES,
  teamPlayerResponse,
  type TeamErrorReply,
} from './teamRoutes.js';

// Schémas du contrat (docs/api-reference.md, « Schémas Zod »).
const identifier = z.string().uuid().transform((value) => value.toLowerCase());
const sport = z.enum(ACTIVITY_TYPES);

const duelParams = z.object({ id: identifier });
const proposeDuelBody = z.strictObject({
  opponentTeamId: identifier,
  sport,
  participantCount: z.number().int().min(DUEL_MIN_PARTICIPANTS).max(DUEL_MAX_PARTICIPANTS),
});
const answerDuelBody = z.strictObject({ accept: z.boolean() });
const duelSelectionBody = z.strictObject({
  playerIds: z
    .array(identifier)
    .max(DUEL_MAX_PARTICIPANTS)
    .refine((ids) => new Set(ids).size === ids.length),
});

const INVALID_DUEL = 'Identifiant du duel invalide.';
const INVALID_PROPOSAL = 'Équipe, sport ou nombre de participants invalide.';
const INVALID_ANSWER = 'Réponse invalide.';
const INVALID_SELECTION = 'Sélection invalide.';

/** Refus du service et leur réponse (tableau « Codes d'erreur » du contrat). */
export const DUEL_REFUSAL_REPLIES: Readonly<Record<DuelRefusal, TeamErrorReply>> = {
  'no-team': TEAM_REFUSAL_REPLIES['no-team'],
  'not-captain': TEAM_REFUSAL_REPLIES['not-captain'],
  'player-not-found': TEAM_REFUSAL_REPLIES['player-not-found'],
  'opponent-not-found': { status: 404, body: { error: 'Équipe introuvable.' } },
  'not-enough-members': {
    status: 409,
    body: {
      code: 'NOT_ENOUGH_MEMBERS',
      error: 'Ton équipe n’a pas assez de membres pour ce nombre de participants.',
    },
  },
  'team-duel-open': {
    status: 409,
    body: { code: 'TEAM_DUEL_ALREADY_OPEN', error: 'Ton équipe a déjà un duel en cours.' },
  },
  'opponent-duel-open': {
    status: 409,
    body: { code: 'OPPONENT_DUEL_ALREADY_OPEN', error: 'Cette équipe a déjà un duel en cours.' },
  },
  // Identifiant inconnu ou duel inaccessible au joueur : même réponse.
  'not-found': { status: 404, body: { error: 'Duel introuvable.' } },
  'not-proposed': {
    status: 409,
    body: { code: 'DUEL_NOT_PROPOSED', error: 'Ce duel n’attend plus de réponse.' },
  },
  'not-preparing': {
    status: 409,
    body: { code: 'DUEL_NOT_PREPARING', error: 'Ce duel n’est pas en préparation.' },
  },
  'too-many': {
    status: 409,
    body: { code: 'SELECTION_TOO_LARGE', error: 'La sélection dépasse le nombre de participants du duel.' },
  },
  'not-selected': {
    status: 409,
    body: { code: 'NOT_SELECTED', error: 'Tu ne fais pas partie de la sélection de ce duel.' },
  },
  'not-cancellable': {
    status: 409,
    body: { code: 'DUEL_NOT_CANCELLABLE', error: 'Ce duel ne peut plus être annulé.' },
  },
};

const isoOrNull = (date: Date | null | undefined) => (date ? date.toISOString() : null);

/**
 * Duel vu par le lecteur, champ par champ (liste blanche) : sa propre équipe, l'adversaire en
 * totaux seulement, sa participation et le résultat absolu, le même des deux côtés. Jamais de
 * liste ni de contribution adverse, d'identifiant de sortie, de coordonnées ni de tracé.
 */
function duelResponse(view: DuelView) {
  const { duel, state, teams, viewerSide, counts, distances, viewerParticipant } = view;
  const opponentSide = opposingSide(viewerSide);
  const waiting = state.status === 'proposed' || state.status === 'preparing';
  return {
    id: duel.id,
    status: state.status,
    sport: duel.sport,
    participantCount: duel.participantCount,
    createdAt: duel.createdAt.toISOString(),
    pendingUntil: waiting ? duel.pendingUntil.toISOString() : null,
    answeredAt: isoOrNull(duel.answeredAt),
    startsAt: isoOrNull(duel.schedule?.startsAt),
    competitionEndsAt: isoOrNull(duel.schedule?.competitionEndsAt),
    syncEndsAt: isoOrNull(duel.schedule?.syncEndsAt),
    finishedAt: isoOrNull(state.finishedAt),
    myTeam: {
      id: teams[viewerSide].id,
      name: teams[viewerSide].name,
      side: viewerSide,
      selectedCount: counts[viewerSide].selected,
      confirmedCount: counts[viewerSide].confirmed,
      distanceMeters: distances ? distances[viewerSide] : null,
    },
    opponent: {
      id: teams[opponentSide].id,
      name: teams[opponentSide].name,
      avatarUrl: teams[opponentSide].avatarUrl,
      confirmedCount: counts[opponentSide].confirmed,
      distanceMeters: distances ? distances[opponentSide] : null,
    },
    me: {
      role: view.viewerRole,
      selected: viewerParticipant !== null,
      confirmed: viewerParticipant !== null && viewerParticipant.confirmedAt !== null,
      contributionMeters: distances ? distances.viewer : null,
    },
    result:
      state.status === 'closed' && duel.result !== null
        ? {
            winnerTeamId: duelWinnerTeamId(duel),
            draw: duel.result.outcome === 'draw',
            // Points d'équipe (#199) ; `null` pour un duel démarré avant leur mise en place.
            points: duel.result.points && {
              myTeam: duel.result.points[viewerSide],
              opponent: duel.result.points[opponentSide],
            },
          }
        : null,
  };
}

/** Détail et réponses des écritures : la sélection de son côté, ou `null` hors de l'équipe. */
function duelDetailResponse(view: DuelDetailView) {
  return {
    ...duelResponse(view),
    lineup:
      view.lineup === null
        ? null
        : view.lineup.map((entry) => ({
            player: teamPlayerResponse(entry.player),
            confirmed: entry.confirmedAt !== null,
          })),
    // Sélection adverse : un compte public avec son profil, un compte privé sous un alias.
    opponentLineup:
      view.opponentLineup === null
        ? null
        : view.opponentLineup.map((entry) => {
            const confirmed = entry.confirmedAt !== null;
            return entry.player.accountVisibility === 'private'
              ? { player: null, alias: duelParticipantAlias(view.duel.id, entry.player.id), confirmed }
              : { player: teamPlayerResponse(entry.player), alias: null, confirmed };
          }),
  };
}

/** Traduit un refus du service ; toute autre erreur remonte (500). */
function sendRefusal(reply: FastifyReply, error: unknown) {
  if (!(error instanceof DuelActionError)) throw error;
  const { status, body } = DUEL_REFUSAL_REPLIES[error.refusal];
  return reply.code(status).send(body);
}

/**
 * Duels entre équipes (#150), contrat dans docs/api-reference.md (« Équipes et duels »). Le
 * joueur est toujours celui du jeton : la confirmation n'agit que sur lui.
 */
export function registerDuelRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  duels: DuelService,
): void {
  const readOptions = { onRequest: noStore, preHandler: authenticate };
  const limitedOptions = (max: number, timeWindow: '1 minute' | '1 hour') => ({
    ...readOptions,
    config: perPlayerLimit(max, timeWindow),
  });

  app.get('/api/duels', readOptions, async (req) => {
    const views = await duels.list(req.user.sub);
    return { duels: views.map(duelResponse) };
  });

  app.post('/api/duels', limitedOptions(10, '1 hour'), async (req, reply) => {
    const body = proposeDuelBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_PROPOSAL });
    try {
      const duel = await duels.propose(req.user.sub, body.data);
      return reply.code(201).send({ duel: duelDetailResponse(duel) });
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.get('/api/duels/:id', readOptions, async (req, reply) => {
    const params = duelParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_DUEL });
    try {
      return { duel: duelDetailResponse(await duels.detail(req.user.sub, params.data.id)) };
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.put('/api/duels/:id/answer', limitedOptions(30, '1 minute'), async (req, reply) => {
    const params = duelParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_DUEL });
    const body = answerDuelBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_ANSWER });
    try {
      return { duel: duelDetailResponse(await duels.answer(req.user.sub, params.data.id, body.data.accept)) };
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.put('/api/duels/:id/selection', limitedOptions(30, '1 minute'), async (req, reply) => {
    const params = duelParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_DUEL });
    const body = duelSelectionBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_SELECTION });
    try {
      const duel = await duels.replaceSelection(req.user.sub, params.data.id, body.data.playerIds);
      return { duel: duelDetailResponse(duel) };
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.put('/api/duels/:id/confirmation', limitedOptions(30, '1 minute'), async (req, reply) => {
    const params = duelParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_DUEL });
    try {
      return { duel: duelDetailResponse(await duels.confirm(req.user.sub, params.data.id)) };
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.delete('/api/duels/:id/confirmation', limitedOptions(30, '1 minute'), async (req, reply) => {
    const params = duelParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_DUEL });
    try {
      return { duel: duelDetailResponse(await duels.withdrawConfirmation(req.user.sub, params.data.id)) };
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });

  app.delete('/api/duels/:id', limitedOptions(30, '1 minute'), async (req, reply) => {
    const params = duelParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_DUEL });
    try {
      return { duel: duelDetailResponse(await duels.cancel(req.user.sub, params.data.id)) };
    } catch (error) {
      return sendRefusal(reply, error);
    }
  });
}
