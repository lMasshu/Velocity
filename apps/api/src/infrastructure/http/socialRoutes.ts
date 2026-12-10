import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { ACTIVITY_TYPES } from '../../core/entities/activity.js';
import {
  CannotFollowSelfError,
  FEED_DEFAULT_LIMIT,
  FEED_MAX_LIMIT,
  LEADERBOARD_METRICS,
  PlayerNotFoundError,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  SocialService,
} from '../../core/services/socialService.js';
import type { PlayerSuggestion } from '../../core/services/playerSuggestions.js';
import { firstIssue, summaryQuerySchema } from './commonSchemas.js';

const playerSearchSchema = z.object({
  q: z.string().max(40, 'Recherche trop longue (40 caractères maximum)').optional().default(''),
  limit: z.coerce
    .number()
    .int('limit doit être un entier')
    .min(1, 'limit doit être au moins 1')
    .max(SEARCH_MAX_LIMIT, `limit vaut au plus ${SEARCH_MAX_LIMIT}`)
    .optional()
    .default(SEARCH_DEFAULT_LIMIT),
});

const feedQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int('limit doit être un entier')
    .min(1, 'limit doit être au moins 1')
    .max(FEED_MAX_LIMIT, `limit vaut au plus ${FEED_MAX_LIMIT}`)
    .optional()
    .default(FEED_DEFAULT_LIMIT),
});

/** Critère et sport du classement entre amis ; la période passe par `summaryQuerySchema`. */
const leaderboardFilterSchema = z.object({
  metric: z.enum(LEADERBOARD_METRICS, { error: 'Critère de classement inconnu' }).optional(),
  sport: z.enum(ACTIVITY_TYPES, { error: 'Sport inconnu' }).optional(),
});

/**
 * Suggestion d'ami renvoyée au client : le joueur à plat et les seuls détails de sa raison.
 * Liste blanche : un champ ajouté plus tard au cœur n'est pas exposé par accident.
 */
function suggestionResponse(suggestion: PlayerSuggestion) {
  switch (suggestion.reason) {
    case 'follows-you':
      return { ...suggestion.player, reason: suggestion.reason };
    case 'main-zone':
    case 'last-zone':
      return { ...suggestion.player, reason: suggestion.reason, activityCount: suggestion.activityCount };
    case 'mutual-friends':
      return {
        ...suggestion.player,
        reason: suggestion.reason,
        mutualCount: suggestion.mutualCount,
        viaUsername: suggestion.viaUsername,
      };
  }
}

/** Recherche de joueurs, amis, fil des sorties, classement et suggestions. */
export function registerSocialRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  socialService: SocialService,
): void {
  // 3 bis. Amis (le joueur est toujours celui du jeton)
  app.get('/api/players', { preHandler: authenticate }, async (req, reply) => {
    const parsed = playerSearchSchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    const { q, limit } = parsed.data;
    return { players: await socialService.search(req.user.sub, q, limit) };
  });

  app.get('/api/friends', { preHandler: authenticate }, async (req) => {
    return { friends: await socialService.friends(req.user.sub) };
  });

  // Fil des sorties des joueurs que je suis, la plus récente en premier. Vignette du tracé
  // seulement si le joueur montre sa carte, sans son départ ni son arrivée (#120).
  app.get('/api/friends/activities', { preHandler: authenticate }, async (req, reply) => {
    const parsed = feedQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    return { activities: await socialService.friendsFeed(req.user.sub, parsed.data.limit) };
  });

  // Classement entre amis : moi + les joueurs que je suis, sur la période envoyée par l'appli
  // (« semaine en cours » dépend du fuseau du téléphone), par critère et par sport.
  app.get('/api/friends/leaderboard', { preHandler: authenticate }, async (req, reply) => {
    const period = summaryQuerySchema.safeParse(req.query);
    if (!period.success) {
      return reply.status(400).send({ error: firstIssue(period.error) });
    }
    const filter = leaderboardFilterSchema.safeParse(req.query);
    if (!filter.success) {
      return reply.status(400).send({ error: firstIssue(filter.error) });
    }
    const entries = await socialService.leaderboard(
      req.user.sub,
      new Date(period.data.from),
      new Date(period.data.to),
      filter.data,
    );
    return {
      leaderboard: entries.map(
        ({ player, distanceMeters, activityCount, progressPoints, contribution, rank, isMe }) => ({
          ...player,
          distanceMeters,
          activityCount,
          progressPoints,
          contribution,
          rank,
          isMe,
        }),
      ),
    };
  });

  app.get('/api/friends/suggestions', { preHandler: authenticate }, async (req) => {
    const { suggestions, hasGpsActivity } = await socialService.suggestions(req.user.sub);
    return {
      hasGpsActivity,
      suggestions: suggestions.map(suggestionResponse),
    };
  });

  app.put('/api/friends/:id', { preHandler: authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      await socialService.follow(req.user.sub, id);
      return reply.status(204).send();
    } catch (err) {
      if (err instanceof CannotFollowSelfError) {
        return reply.status(400).send({ error: err.message });
      }
      if (err instanceof PlayerNotFoundError) {
        return reply.status(404).send({ error: err.message });
      }
      throw err;
    }
  });

  app.delete('/api/friends/:id', { preHandler: authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await socialService.unfollow(req.user.sub, id);
    return reply.status(204).send();
  });
}
