import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { RewardRepository } from '../../core/ports/rewardRepository.js';
import { findReward, isRewardUnlocked, rewardViews } from '../../core/services/rewards.js';

const equipSchema = z.strictObject({
  frame: z.string().max(80).nullable(),
});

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
    const reward = parsed.success && parsed.data.frame !== null ? findReward(parsed.data.frame) : undefined;
    if (!parsed.success || (parsed.data.frame !== null && reward?.slot !== 'frame')) {
      return reply.code(400).send({ error: 'Récompense invalide.' });
    }
    if (!rewardRepo) return reply.code(503).send({ error: 'Récompenses indisponibles.' });
    const playerId = req.user.sub;
    const state = await rewardRepo.readState(playerId);
    if (!state) return reply.code(401).send({ error: 'Authentification requise' });
    if (reward && !isRewardUnlocked(reward, state.facts)) {
      return reply.code(409).send({ code: 'REWARD_LOCKED', error: 'Récompense verrouillée.' });
    }
    await rewardRepo.equip(playerId, 'frame', parsed.data.frame);
    return { equipped: { ...state.equipped, frame: parsed.data.frame } };
  });
}
