import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { achievementProgress, achievements, achievementViews, readFeaturedAchievements, selectFeaturedAchievements } from '../../core/services/achievements.js';
import type { AchievementRepository } from '../../core/ports/achievementRepository.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';

/** Trophées du joueur connecté : liste, sélection mise en avant et réclamation. */
export function registerAchievementRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  playerRepo: IPlayerRepository,
  achievementRepo: AchievementRepository | undefined,
): void {
  app.get('/api/players/me/achievements', { preHandler: authenticate }, async (req, reply) => {
    const repo = achievementRepo;
    if (!repo) return reply.code(503).send({ error: 'Accomplissements indisponibles.' });
    const playerId = req.user.sub;
    const [claims, facts] = await Promise.all([repo.listClaims(playerId), repo.readFacts(playerId)]);
    return { achievements: achievementViews(facts, claims), longestRunMeters: facts.longestRunMeters };
  });

  const featuredUrl = '/api/players/me/featured-achievements';
  const featuredSchema = z.strictObject({
    achievementIds: z.array(z.string().max(80)).max(3)
      .refine((ids) => new Set(ids).size === ids.length),
  });
  const knownFeaturedIds = new Set(achievements.map((item) => item.familyId ?? item.id));
  app.get(featuredUrl, { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const repo = achievementRepo;
    return { featuredAchievements: repo ? await readFeaturedAchievements(repo, req.user.sub) : [] };
  });
  app.put(featuredUrl, { preHandler: authenticate }, async (req, reply) => {
    const parsed = featuredSchema.safeParse(req.body);
    if (!parsed.success || parsed.data.achievementIds.some((id) => !knownFeaturedIds.has(id))) {
      return reply.code(400).send({ error: 'Sélection de trophées invalide.' });
    }
    const repo = achievementRepo;
    if (!repo) return reply.code(503).send({ error: 'Accomplissements indisponibles.' });
    const playerId = req.user.sub;
    if (!(await playerRepo.findById(playerId))) return reply.code(401).send({ error: 'Authentification requise' });
    const { achievementIds } = parsed.data;
    const [facts, claims] = await Promise.all([repo.readFacts(playerId), repo.listClaims(playerId)]);
    const featuredAchievements = selectFeaturedAchievements(achievementIds, achievementViews(facts, claims));
    if (featuredAchievements.length !== achievementIds.length) {
      return reply.code(409).send({ error: 'Trophée verrouillé.' });
    }
    await repo.saveFeaturedIds(playerId, achievementIds);
    return { achievementIds, featuredAchievements };
  });

  app.post<{ Params: { id: string } }>('/api/players/me/achievements/:id/claim', {
    preHandler: authenticate,
  }, async (req, reply) => {
    const definition = achievements.find(({ id }) => id === req.params.id);
    if (!definition && req.params.id !== 'first-run-20k') {
      return reply.code(404).send({ error: 'Trophée introuvable.' });
    }
    const repo = achievementRepo;
    if (!repo) return reply.code(503).send({ error: 'Accomplissements indisponibles.' });
    const playerId = req.user.sub;
    const existing = (await repo.listClaims(playerId)).get(req.params.id);
    if (existing) return { ...existing, newlyClaimed: false };
    if (!definition) return reply.code(404).send({ error: 'Trophée introuvable.' });
    const facts = await repo.readFacts(playerId);
    if (achievementProgress(definition, facts) < definition.target) {
      return reply.code(409).send({ code: 'ACHIEVEMENT_LOCKED', error: 'Trophée verrouillé.' });
    }
    return repo.claim(playerId, definition.id, definition.xpReward);
  });
}
