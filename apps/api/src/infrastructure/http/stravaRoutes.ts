import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';

export interface StravaConnection {
  returnUrl: string;
  connection(playerId: string): Promise<string | null>;
  authorize(playerId: string): Promise<string>;
  complete(state: string, code?: string): Promise<boolean>;
  disconnect(playerId: string): Promise<void>;
}

const callbackQuery = z.object({
  state: z.string().min(1).max(128),
  code: z.string().min(1).max(512).optional(),
  scope: z.string().max(512).optional(),
});

export function registerStravaRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  integration?: StravaConnection,
): void {
  const protectedRoute = { preHandler: authenticate };
  app.get('/api/strava/connection', protectedRoute, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return {
      available: Boolean(integration),
      athleteId: (await integration?.connection(req.user.sub)) ?? null,
    };
  });
  app.post('/api/strava/authorize', protectedRoute, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!integration) return reply.code(503).send({ error: 'Strava indisponible.' });
    return { url: await integration.authorize(req.user.sub) };
  });
  app.get('/api/strava/callback', async (req, reply) => {
    if (!integration) return reply.code(503).send({ error: 'Strava indisponible.' });
    const query = callbackQuery.safeParse(req.query);
    const destination = new URL(integration.returnUrl);
    let connected = false;
    if (query.success) {
      const { state, scope, code } = query.data;
      try {
        const canWrite = scope?.split(/[,\s]+/).includes('activity:write');
        connected = await integration.complete(state, canWrite ? code : undefined);
      } catch {
        req.log.warn('Échec de la liaison Strava');
      }
    }
    destination.searchParams.set('strava', connected ? 'connected' : 'failed');
    return reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
      .redirect(destination.href);
  });
  app.delete('/api/strava/connection', protectedRoute, async (req, reply) => {
    if (!integration) return reply.code(503).send({ error: 'Strava indisponible.' });
    await integration.disconnect(req.user.sub);
    return reply.code(204).send();
  });
}
