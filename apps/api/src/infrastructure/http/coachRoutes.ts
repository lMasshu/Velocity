import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { COACH_GOAL_MAX_LENGTH } from '../../core/entities/player.js';
import { CoachService, InvalidCoachGoalError } from '../../core/services/coachService.js';
import { OllamaUnavailableError } from '../../core/services/ollamaClient.js';
import { firstIssue } from './commonSchemas.js';

const coachSettingsSchema = z.object({
  coachEnabled: z.boolean().optional(),
  coachGoalText: z
    .string()
    .max(COACH_GOAL_MAX_LENGTH, `Objectif trop long (${COACH_GOAL_MAX_LENGTH} caractères maximum)`)
    .nullable()
    .optional(),
  coachRaceDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date de course invalide')
    .nullable()
    .optional(),
});

/** Coach IA : réglages et rapport hebdomadaire. */
export function registerCoachRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  coachService: CoachService,
): void {
  // 5. Coach IA
  app.get('/api/coach/settings', { preHandler: authenticate }, async (req) => {
    return coachService.getSettings(req.user.sub);
  });

  app.put('/api/coach/settings', { preHandler: authenticate }, async (req, reply) => {
    const parsed = coachSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    try {
      return await coachService.updateSettings(req.user.sub, parsed.data);
    } catch (err) {
      if (err instanceof InvalidCoachGoalError) {
        return reply.status(400).send({ error: err.message });
      }
      throw err;
    }
  });

  app.get('/api/coach/weekly-report', { preHandler: authenticate }, async (req, reply) => {
    try {
      return await coachService.getWeeklyReport(req.user.sub);
    } catch (err: unknown) {
      if (err instanceof OllamaUnavailableError) {
        return reply.status(503).send({ error: err.message, serviceUnavailable: true });
      }
      const message =
        err instanceof Error ? err.message : 'Erreur de génération du rapport';
      return reply.status(500).send({ error: message });
    }
  });
}
