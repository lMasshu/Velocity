import type { FastifyInstance, FastifyReply, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import {
  REPORT_MESSAGE_MAX_LENGTH,
  REPORT_REASONS,
} from '../../core/ports/moderationRepository.js';
import {
  CannotModerateSelfError,
  ModerationService,
  ReportMessageRequiredError,
} from '../../core/services/moderationService.js';
import { PlayerNotFoundError } from '../../core/services/socialService.js';

/** Blocages et signalements de joueurs. */
export function registerModerationRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  moderationService: ModerationService,
): void {
  // Blocages : le joueur bloqué et celui qui bloque deviennent introuvables l'un pour l'autre.
  const moderatedPlayer = z.object({ id: z.string().uuid() });
  const moderationError = (reply: FastifyReply, error: unknown) => {
    if (error instanceof CannotModerateSelfError) {
      return reply.status(400).send({ error: error.message });
    }
    if (error instanceof PlayerNotFoundError) {
      return reply.status(404).send({ error: 'Joueur introuvable.' });
    }
    if (error instanceof ReportMessageRequiredError) {
      return reply.status(400).send({ error: error.message });
    }
    throw error;
  };

  app.get('/api/players/me/blocked', { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { players: await moderationService.listBlocked(req.user.sub) };
  });

  app.post('/api/players/:id/block', { preHandler: authenticate }, async (req, reply) => {
    const params = moderatedPlayer.safeParse(req.params);
    if (!params.success) return reply.status(400).send({ error: 'Identifiant du joueur invalide.' });
    try {
      await moderationService.block(req.user.sub, params.data.id);
      return reply.status(204).send();
    } catch (error) {
      return moderationError(reply, error);
    }
  });

  app.delete('/api/players/:id/block', { preHandler: authenticate }, async (req, reply) => {
    const params = moderatedPlayer.safeParse(req.params);
    if (!params.success) return reply.status(400).send({ error: 'Identifiant du joueur invalide.' });
    await moderationService.unblock(req.user.sub, params.data.id);
    return reply.status(204).send();
  });

  const reportSchema = z.object({
    reason: z.enum(REPORT_REASONS),
    message: z.string().max(REPORT_MESSAGE_MAX_LENGTH).optional(),
  });
  app.post(
    '/api/players/:id/reports',
    { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const params = moderatedPlayer.safeParse(req.params);
      const body = reportSchema.safeParse(req.body);
      if (!params.success) return reply.status(400).send({ error: 'Identifiant du joueur invalide.' });
      if (!body.success) return reply.status(400).send({ error: 'Signalement invalide.' });
      try {
        await moderationService.report(
          req.user.sub,
          params.data.id,
          body.data.reason,
          body.data.message,
        );
        return reply.status(201).send({ reported: true });
      } catch (error) {
        return moderationError(reply, error);
      }
    },
  );
}
