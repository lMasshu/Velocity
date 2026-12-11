import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { RewardRepository } from '../../core/ports/rewardRepository.js';
import { findReward, isKnownRewardId, isRewardUnlocked, rewardViews } from '../../core/services/rewards.js';

const rewardId = z.string().max(80).nullable();

/** Un ou plusieurs emplacements à la fois ; `null` retire la récompense équipée. */
const equipSchema = z.strictObject({
  frame: rewardId.optional(),
  banner: rewardId.optional(),
}).refine((body) => body.frame !== undefined || body.banner !== undefined);

/** Récompenses cosmétiques (#168) : catalogue avec l'état du joueur, et choix équipés. */
export function registerRewardRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  rewardRepo: RewardRepository | undefined,
): void {
  app.get('/api/rewards', { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!rewardRepo) return reply.code(503).send({ error: 'Récompenses indisponibles.' });
    const state = await rewardRepo.readState(req.user.sub);
    if (!state) return reply.code(401).send({ error: 'Authentification requise' });
    return { rewards: rewardViews(state.facts), equipped: state.equipped };
  });

  app.put('/api/rewards/equipped', { preHandler: authenticate }, async (req, reply) => {
    const parsed = equipSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Récompense invalide.' });
    const choices = (['frame', 'banner'] as const).flatMap((slot) => {
      const id = parsed.data[slot];
      return id === undefined ? [] : [{ slot, id }];
    });
    if (choices.some(({ slot, id }) => id !== null && !isKnownRewardId(slot, id))) {
      return reply.code(400).send({ error: 'Récompense invalide.' });
    }
    if (!rewardRepo) return reply.code(503).send({ error: 'Récompenses indisponibles.' });

    const playerId = req.user.sub;
    const state = await rewardRepo.readState(playerId);
    if (!state) return reply.code(401).send({ error: 'Authentification requise' });
    const locked = choices.some(({ id }) => {
      if (id === null) return false;
      const reward = findReward(id, state.facts);
      return !reward || !isRewardUnlocked(reward, state.facts);
    });
    if (locked) return reply.code(409).send({ code: 'REWARD_LOCKED', error: 'Récompense verrouillée.' });

    const changes = Object.fromEntries(choices.map(({ slot, id }) => [slot, id]));
    await rewardRepo.equip(playerId, changes);
    return { equipped: { ...state.equipped, ...changes } };
  });
}
