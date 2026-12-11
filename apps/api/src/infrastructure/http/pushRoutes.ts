import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { pushCategories, withContentConsent } from '../../core/services/pushDelivery.js';
import type { PgPushRepository } from '../repositories/postgres/pgPushRepo.js';

const uuid = z.uuid();
const secret = z.string().regex(/^[a-f0-9]{64}$/);
const proof = z.strictObject({ secret, bindingId: uuid, replacementId: uuid })
  .refine(value => value.bindingId !== value.replacementId);
const registration = z.strictObject({
  secret,
  bindingId: uuid.nullable(),
  nextBindingId: uuid,
  token: z.string().min(1).max(4096),
  channels: z.array(z.enum(pushCategories)).max(3),
});
const rotation = registration.pick({ secret: true, token: true }).extend({ bindingId: uuid });
const preferences = z.strictObject({
  messages: z.boolean().optional(), quests: z.boolean().optional(), raids: z.boolean().optional(),
  messageSender: z.boolean().optional(), messageContent: z.boolean().optional(),
});
const limits = { rateLimit: { max: 60, timeWindow: '1 minute' } };
const invalid = { error: 'Paramètres de notification invalides.' };

export function registerPushRoutes(
  app: FastifyInstance, authenticate: preHandlerHookHandler, repo: PgPushRepository,
): void {
  const protectedRoute = { preHandler: authenticate, config: limits };
  app.get('/api/push/preferences', protectedRoute, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return repo.preferences(req.user.sub);
  });
  app.patch('/api/push/preferences', protectedRoute, async (req, reply) => {
    const body = preferences.safeParse(req.body);
    if (!body.success) return reply.code(400).send(invalid);
    return repo.setPreferences(req.user.sub, withContentConsent(body.data));
  });
  app.put<{ Params: { installationId: string } }>(
    '/api/push/installations/:installationId', protectedRoute, async (req, reply) => {
      const id = uuid.safeParse(req.params.installationId);
      const body = registration.safeParse(req.body);
      if (!id.success || !body.success) return reply.code(400).send(invalid);
      const bindingId = await repo.associate(req.user.sub, id.data, body.data);
      if (!bindingId) return reply.code(409).send({ error: 'Association Android périmée.' });
      return { bindingId };
    },
  );
  app.delete<{ Params: { installationId: string } }>(
    '/api/push/installations/:installationId', protectedRoute, async (req, reply) => {
      const id = uuid.safeParse(req.params.installationId);
      const body = proof.safeParse(req.body);
      if (!id.success || !body.success) return reply.code(400).send(invalid);
      await repo.revoke(id.data, body.data, req.user.sub);
      return reply.code(204).send();
    },
  );
  app.post<{ Params: { installationId: string } }>(
    '/api/push/installations/:installationId/revoke', { config: limits }, async (req, reply) => {
      const id = uuid.safeParse(req.params.installationId);
      const body = proof.safeParse(req.body);
      if (!id.success || !body.success) return reply.code(400).send(invalid);
      await repo.revoke(id.data, body.data);
      return reply.code(204).send();
    },
  );
  app.post<{ Params: { installationId: string } }>(
    '/api/push/installations/:installationId/rotate', { config: limits }, async (req, reply) => {
      const id = uuid.safeParse(req.params.installationId);
      const body = rotation.safeParse(req.body);
      if (!id.success || !body.success) return reply.code(400).send(invalid);
      await repo.rotateToken(id.data, body.data.secret, body.data.bindingId, body.data.token);
      return reply.code(204).send();
    },
  );
  app.get<{ Params: { eventId: string } }>('/api/push/events/:eventId/target', protectedRoute, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const id = uuid.safeParse(req.params.eventId);
    const target = id.success ? await repo.target(req.user.sub, id.data) : null;
    if (!target) return reply.code(404).send({ error: 'Notification introuvable.' });
    return target;
  });
}
