import type { FastifyInstance, FastifyReply, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { LiveRaidRepository } from '../../core/ports/raidRepository.js';
import type { PgRaidQueue } from '../repositories/postgres/pgRaidQueue.js';

export interface RaidRoutesOptions {
  raidQueue?: Pick<PgRaidQueue, 'accept' | 'get'>;
  subscribeRaidChanges?: (refresh: () => void) => () => void;
  raidRepo?: LiveRaidRepository;
}

  const raidBatchSchema = z.object({
    recordingId: z.string().uuid(),
    sport: z.enum(['run', 'bike', 'swim']),
    sequence: z.number().int().min(0).max(2_147_483_647),
    samples: z.array(z.object({
      recordedAt: z.string().datetime(),
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      accuracyM: z.number().finite().nonnegative(),
      altitudeM: z.number().finite().min(-1000).max(10_000).optional(),
      period: z.number().int().nonnegative(),
    })).min(1).max(30),
  });

/**
 * Défis collectifs : liste, région, lots GPS et flux d'événements.
 * Renvoie `refreshRaids`, qui prévient les clients connectés au flux d'un changement.
 */
export function registerRaidRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  { raidQueue, subscribeRaidChanges, raidRepo }: RaidRoutesOptions,
): { refreshRaids: () => void } {
  const raidStreams = new Map<FastifyReply['raw'], string>();
  const refreshRaids = () => {
    for (const stream of raidStreams.keys()) {
      if (!stream.write('data: raids\n\n')) stream.end();
    }
  };
  const unsubscribeRaidChanges = subscribeRaidChanges?.(refreshRaids);
  app.get('/api/raids/events', { preHandler: authenticate }, (req, reply) => {
    const playerId = req.user.sub;
    const playerStreams = [...raidStreams.values()].filter((id) => id === playerId).length;
    if (playerStreams >= 3) {
      return reply.code(429).send({ error: 'Trop de suivis de défis collectifs ouverts pour ce compte.' });
    }
    if (raidStreams.size >= 256) {
      return reply.header('Retry-After', '10').code(503).send({ error: 'Suivi des défis collectifs temporairement indisponible.' });
    }
    reply.hijack();
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) reply.raw.setHeader(name, value);
    }
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write(': connecté\n\n');
    raidStreams.set(reply.raw, playerId);
    const heartbeat = setInterval(() => reply.raw.write(': ping\n\n'), 20_000);
    reply.raw.on('close', () => {
      clearInterval(heartbeat);
      raidStreams.delete(reply.raw);
    });
  });
  app.addHook('preClose', async () => {
    unsubscribeRaidChanges?.();
    for (const stream of raidStreams.keys()) stream.end();
  });
  app.get('/api/raids', { preHandler: authenticate }, async (req, reply) => {
    const query = z.object({
      view: z.enum(['active', 'recent']).default('active'),
      zones: z.enum(['0', '1']).default('1'),
      region: z.string().regex(/^(?:none|\d{2})$/).optional(),
    }).safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: 'Vue des défis collectifs invalide' });
    return raidRepo?.list(req.user.sub, query.data.view === 'recent', query.data.zones === '1', undefined, query.data.region) ?? [];
  });
  app.post('/api/raids/region', { preHandler: authenticate }, async (req, reply) => {
    const coordinates = z.object({
      longitude: z.number().min(-180).max(180),
      latitude: z.number().min(-90).max(90),
    }).safeParse(req.body);
    if (!coordinates.success) return reply.code(400).send({ error: 'Coordonnées invalides' });
    const { longitude, latitude } = coordinates.data;
    return { regionCode: await raidRepo?.locateRegion?.(longitude, latitude) ?? null };
  });
  app.get('/api/raids/:raidId', { preHandler: authenticate }, async (req, reply) => {
    const params = z.object({ raidId: z.string().uuid() }).safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: 'Identifiant de défi collectif invalide' });
    const [raid] = await raidRepo?.list(req.user.sub, false, true, params.data.raidId) ?? [];
    if (!raid) return reply.code(404).send({ error: 'Défi collectif introuvable' });
    return raid;
  });
  app.post('/api/raids/batches', { preHandler: authenticate }, async (req, reply) => {
    const receivedAt = new Date();
    const batch = raidBatchSchema.safeParse(req.body);
    if (!batch.success) return reply.code(400).send({ error: 'Lot GPS invalide' });
    if (raidQueue) {
      let job = await raidQueue.accept(req.user.sub, batch.data);
      if (!job) return reply.code(409).send({ error: 'Séquence ou contenu du lot incompatible' });
      for (let attempt = 0; job?.status === 'pending' && attempt < 8; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        job = await raidQueue.get(req.user.sub, job.batchId);
      }
      if (job?.status === 'confirmed') return job.receipt;
      if (job?.status === 'rejected') return reply.code(409).send({ error: job.reason });
      return reply.code(503).send({ error: 'Lot reçu, confirmation en cours' });
    }
    if (!raidRepo) return reply.code(503).send({ error: 'Défis collectifs indisponibles' });
    const receipt = await raidRepo.confirm(req.user.sub, batch.data, receivedAt);
    if (!receipt) return reply.code(409).send({ error: 'Séquence ou contenu du lot incompatible' });
    if (receipt.contributions.some(({ appliedDamage }) => appliedDamage > 0)) refreshRaids();
    return receipt;
  });
  app.post('/api/raids/batches/async', { preHandler: authenticate }, async (req, reply) => {
    if (!raidQueue) return reply.code(404).send({ error: 'File des défis collectifs désactivée' });
    const batch = raidBatchSchema.safeParse(req.body);
    if (!batch.success) return reply.code(400).send({ error: 'Lot GPS invalide' });
    const result = await raidQueue.accept(req.user.sub, batch.data);
    if (!result) return reply.code(409).send({ error: 'Séquence ou contenu du lot incompatible' });
    return reply.code(202).send(result);
  });
  app.get('/api/raids/batches/:batchId', { preHandler: authenticate }, async (req, reply) => {
    const params = z.object({ batchId: z.string().uuid() }).safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: 'Identifiant de lot invalide' });
    const result = await raidQueue?.get(req.user.sub, params.data.batchId);
    return result ?? reply.code(404).send({ error: 'Lot de contribution introuvable' });
  });
  return { refreshRaids };
}
