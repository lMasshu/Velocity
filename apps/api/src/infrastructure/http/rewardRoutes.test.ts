import { expect, it } from 'vitest';
import type { RewardRepository, RewardState } from '../../core/ports/rewardRepository.js';
import { buildTestApp, registerPlayer } from '../../test/testApp.js';

function memoryRewards(levels: Map<string, number>): RewardRepository {
  const equipped = new Map<string, string | null>();
  return {
    async readState(playerId): Promise<RewardState> {
      return {
        facts: { level: levels.get(playerId) ?? 1, completedObjectives: 0 },
        equipped: { frame: equipped.get(playerId) ?? null },
      };
    },
    async equip(playerId, _slot, rewardId) {
      equipped.set(playerId, rewardId);
    },
  };
}

it('liste les récompenses du joueur et refuse d’équiper un cadre verrouillé, même par l’API', async () => {
  const levels = new Map<string, number>();
  const app = await buildTestApp({ rewardRepo: memoryRewards(levels) });
  try {
    const alice = await registerPlayer(app);
    levels.set(alice.playerId, 12);
    const equip = (frame: unknown) => app.inject({
      method: 'PUT', url: '/api/rewards/equipped', headers: alice.headers, payload: { frame },
    });

    expect((await app.inject({ url: '/api/rewards' })).statusCode).toBe(401);
    const list = await app.inject({ url: '/api/rewards', headers: alice.headers });
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.json().equipped).toEqual({ frame: null });
    expect(list.json().rewards).toContainEqual(expect.objectContaining({ id: 'frame-level-10', unlocked: true }));
    expect(list.json().rewards).toContainEqual(expect.objectContaining({ id: 'frame-level-20', unlocked: false }));

    expect((await equip('frame-level-20')).json()).toMatchObject({ code: 'REWARD_LOCKED' });
    expect((await equip('frame-level-20')).statusCode).toBe(409);
    expect((await equip('inconnu')).statusCode).toBe(400);
    expect((await app.inject({
      method: 'PUT', url: '/api/rewards/equipped', headers: alice.headers, payload: { frame: null, banner: 'x' },
    })).statusCode).toBe(400);

    expect((await equip('frame-level-10')).json()).toEqual({ equipped: { frame: 'frame-level-10' } });
    expect((await app.inject({ url: '/api/rewards', headers: alice.headers })).json().equipped)
      .toEqual({ frame: 'frame-level-10' });
    expect((await equip(null)).json()).toEqual({ equipped: { frame: null } });
  } finally {
    await app.close();
  }
});

it('signale des récompenses indisponibles sans dépôt', async () => {
  const app = await buildTestApp();
  try {
    const alice = await registerPlayer(app);
    expect((await app.inject({ url: '/api/rewards', headers: alice.headers })).statusCode).toBe(503);
  } finally {
    await app.close();
  }
});
