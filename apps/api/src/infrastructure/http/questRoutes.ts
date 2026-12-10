import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { ACTIVITY_TYPES } from '../../core/entities/activity.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';
import { hasSeparatedLoopCheckpoints, newDailyQuest, questDay, routedQuestMinimumDistance, verifiesQuest, type DailyQuestRepository } from '../../core/services/dailyQuest.js';
import { dailyQuestOffers, minimumCheckpointRatio } from '../../core/services/questConfig.js';

/** Défis du jour : offres, défi en cours, démarrage et résultat. */
export function registerQuestRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  playerRepo: IPlayerRepository,
  questRepo: DailyQuestRepository,
): void {
  const questPoint = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
  const questGoal = z.discriminatedUnion('type', [
    z.object({ type: z.literal('distance'), meters: z.number().int().positive().max(36_000) }),
    z.object({ type: z.literal('swim'), meters: z.number().int().positive() }),
    z.object({ type: z.literal('loop'), checkpoints: z.array(questPoint).min(2).max(32) }),
    z.object({ type: z.literal('poi'), checkpoints: z.tuple([questPoint]) }),
  ]);
  const startQuest = z.object({
    goal: questGoal, seconds: z.number().int().min(300).max(14_400),
    origin: questPoint.optional(),
    sport: z.enum(ACTIVITY_TYPES).optional(),
  }).refine(({ goal, sport }) => (goal.type === 'swim') === (sport === 'swim'));
  const finishQuest = z.discriminatedUnion('status', [
    z.object({ id: z.string().uuid(), status: z.literal('abandoned') }),
    z.object({ id: z.string().uuid(), status: z.literal('completed'), day: z.string().date().optional(), fixes: z.array(z.object({
      coords: questPoint, accuracy: z.number().finite().nonnegative(), timestamp: z.number().int().positive(),
    })).min(1).max(15_000) }),
  ]);

  const questOfferQuery = z.object({
    sport: z.enum(ACTIVITY_TYPES).default('run'),
  });
  app.get('/api/quests/offers', { preHandler: authenticate }, async (req, reply) => {
    const parsed = questOfferQuery.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: 'Sport invalide pour les défis du jour.' });
    const player = await playerRepo.findById(req.user.sub);
    if (!player) return reply.code(401).send({ error: 'Authentification requise' });
    const day = questDay(Date.now());
    return { day, offers: dailyQuestOffers(day, player.level, parsed.data.sport) };
  });

  app.get('/api/quests/today', { preHandler: authenticate }, async (req) => {
    const now = Date.now();
    const quest = await questRepo.get(req.user.sub, questDay(now));
    return { quest: quest?.status === 'active' && quest.expiresAt <= now ? null : quest };
  });

  app.post('/api/quests/today', { preHandler: authenticate }, async (req, reply) => {
    const parsed = startQuest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Objectif du défi invalide.' });
    if (parsed.data.goal.type === 'loop' && !hasSeparatedLoopCheckpoints(parsed.data.goal.checkpoints)) {
      return reply.code(422).send({ error: 'La boucle doit comporter une étape à plus de 100 m de l’arrivée.' });
    }
    const player = await playerRepo.findById(req.user.sub);
    if (!player) return reply.code(401).send({ error: 'Authentification requise' });
    const quest = newDailyQuest(parsed.data.goal, parsed.data.seconds, Date.now(), parsed.data.sport);
    const offer = dailyQuestOffers(quest.day, player.level, quest.sport ?? 'run')
      .find(candidate => candidate.type === quest.goal.type);
    if (!offer) return reply.code(400).send({ error: 'Ce défi n’est pas proposé pour ce sport.' });
    if ('meters' in quest.goal && quest.goal.meters !== offer.targetMeters) {
      return reply.code(422).send({ error: 'Objectif différent de l’offre du jour. Recharge les défis.' });
    }
    if ('checkpoints' in quest.goal && parsed.data.origin) {
      if (routedQuestMinimumDistance(parsed.data.origin, quest.goal.checkpoints) <
          offer.targetMeters * minimumCheckpointRatio) {
        return reply.code(422).send({ error: 'Le tracé ne correspond pas à l’objectif du défi.' });
      }
    }
    // Older clients do not send a departure point for routed quests.
    if (!('checkpoints' in quest.goal) || parsed.data.origin) quest.rewardXp = offer.rewardXp;
    if ('difficulty' in offer) {
      quest.difficulty = offer.difficulty;
      quest.difficultyLabel = offer.label;
    }
    if (!await questRepo.start(req.user.sub, quest)) {
      return reply.code(409).send({ error: 'Un défi est déjà en cours ou réussi aujourd’hui.' });
    }
    return reply.code(201).send({ quest });
  });

  app.put('/api/quests/today', { preHandler: authenticate, bodyLimit: 2_000_000 }, async (req, reply) => {
    const parsed = finishQuest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Résultat du défi invalide.' });
    const { id, status } = parsed.data;
    const now = Date.now();
    const day = parsed.data.status === 'completed' ? parsed.data.day ?? questDay(now) : questDay(now);
    const quest = await questRepo.get(req.user.sub, day, id);
    if (quest?.id !== id) return reply.code(404).send({ error: 'Défi introuvable.' });
    if (quest.status === status) return { quest };
    if (parsed.data.status === 'completed' && !verifiesQuest(quest, parsed.data.fixes, now)) {
      return reply.code(422).send({ error: 'Objectif GPS non validé dans le délai.' });
    }
    await questRepo.finish(req.user.sub, quest, status, now);
    const current = await questRepo.get(req.user.sub, quest.day);
    if (current?.id === id && current.status === status) return { quest: current };
    return reply.code(409).send({ error: 'Cette tentative n’est plus active.' });
  });
}
