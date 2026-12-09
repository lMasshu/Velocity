import { expect, it } from 'vitest';
import type { RewardRepository, RewardState } from '../../core/ports/rewardRepository.js';
import type { EquippedRewards, RewardFacts } from '../../core/services/rewards.js';
import { buildTestApp, registerPlayer } from '../../test/testApp.js';

const EVENT_ID = '7d4a2f1e-9b3c-4e8a-a1d2-3c4b5a6f7e80';
const OTHER_EVENT_ID = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e';

function memoryRewards(facts: Map<string, Partial<RewardFacts>>): RewardRepository {
  const equipped = new Map<string, EquippedRewards>();
  return {
    async readState(playerId): Promise<RewardState> {
      return {
        facts: {
          level: 1,
          completedObjectives: 0,
          completedNational: 0,
          completedEvents: [],
          completedRegions: [],
          ...facts.get(playerId),
        },
        equipped: equipped.get(playerId) ?? { frame: null, banner: null },
      };
    },
    async equip(playerId, changes) {
      equipped.set(playerId, { frame: null, banner: null, ...equipped.get(playerId), ...changes });
    },
  };
}

it('liste les récompenses du joueur et refuse d’équiper un cadre verrouillé, même par l’API', async () => {
  const facts = new Map<string, Partial<RewardFacts>>();
  const app = await buildTestApp({ rewardRepo: memoryRewards(facts) });
  try {
    const alice = await registerPlayer(app);
    facts.set(alice.playerId, { level: 12 });
    const equip = (payload: Record<string, unknown>) => app.inject({
      method: 'PUT', url: '/api/rewards/equipped', headers: alice.headers, payload,
    });

    expect((await app.inject({ url: '/api/rewards' })).statusCode).toBe(401);
    const list = await app.inject({ url: '/api/rewards', headers: alice.headers });
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.json().equipped).toEqual({ frame: null, banner: null });
    expect(list.json().rewards).toContainEqual(expect.objectContaining({ id: 'frame-level-10', unlocked: true }));
    expect(list.json().rewards).toContainEqual(expect.objectContaining({ id: 'frame-level-20', unlocked: false }));

    expect((await equip({ frame: 'frame-level-20' })).json()).toMatchObject({ code: 'REWARD_LOCKED' });
    expect((await equip({ frame: 'frame-level-20' })).statusCode).toBe(409);
    expect((await equip({ frame: 'inconnu' })).statusCode).toBe(400);
    expect((await equip({})).statusCode).toBe(400);
    expect((await equip({ frame: null, palette: 'x' })).statusCode).toBe(400);

    expect((await equip({ frame: 'frame-level-10' })).json())
      .toEqual({ equipped: { frame: 'frame-level-10', banner: null } });
    expect((await app.inject({ url: '/api/rewards', headers: alice.headers })).json().equipped)
      .toEqual({ frame: 'frame-level-10', banner: null });
    expect((await equip({ frame: null })).json()).toEqual({ equipped: { frame: null, banner: null } });
  } finally {
    await app.close();
  }
});

it('équipe une bannière débloquée et refuse celle d’un événement sans contribution', async () => {
  const facts = new Map<string, Partial<RewardFacts>>();
  const app = await buildTestApp({ rewardRepo: memoryRewards(facts) });
  try {
    const alice = await registerPlayer(app);
    const equip = (payload: Record<string, unknown>) => app.inject({
      method: 'PUT', url: '/api/rewards/equipped', headers: alice.headers, payload,
    });

    expect((await equip({ banner: 'banner-france' })).statusCode).toBe(409);
    expect((await equip({ banner: 'frame-level-5' })).statusCode).toBe(400);
    expect((await equip({ banner: 'banner-event-inconnu' })).statusCode).toBe(400);

    facts.set(alice.playerId, {
      level: 5,
      completedNational: 1,
      completedEvents: [{ raidId: EVENT_ID, name: 'Marathon de Paris', imageUrl: null }],
    });
    expect((await equip({ banner: `banner-event-${OTHER_EVENT_ID}` })).statusCode).toBe(409);
    // Les deux emplacements sont vérifiés avant d'enregistrer quoi que ce soit.
    expect((await equip({ frame: 'frame-level-5', banner: 'banner-france' })).json())
      .toEqual({ equipped: { frame: 'frame-level-5', banner: 'banner-france' } });
    expect((await equip({ frame: null, banner: `banner-event-${OTHER_EVENT_ID}` })).statusCode).toBe(409);
    expect((await equip({ banner: `banner-event-${EVENT_ID}` })).json())
      .toEqual({ equipped: { frame: 'frame-level-5', banner: `banner-event-${EVENT_ID}` } });

    const list = await app.inject({ url: '/api/rewards', headers: alice.headers });
    expect(list.json().rewards).toContainEqual(expect.objectContaining({
      id: `banner-event-${EVENT_ID}`, slot: 'banner', unlocked: true, imageUrl: null,
    }));
  } finally {
    await app.close();
  }
});

it('montre la bannière avec le profil complet, jamais sur l’en-tête d’un compte privé', async () => {
  const facts = new Map<string, Partial<RewardFacts>>();
  const app = await buildTestApp({ rewardRepo: memoryRewards(facts) });
  try {
    const [alice, bob, camille] = await Promise.all([registerPlayer(app), registerPlayer(app), registerPlayer(app)]);
    facts.set(alice.playerId, { completedNational: 1 });
    const follow = async (from: typeof alice, to: typeof alice) => {
      const response = await app.inject({ method: 'PUT', url: `/api/friends/${to.playerId}`, headers: from.headers });
      expect(response.statusCode).toBe(204);
    };
    const profile = async (viewer: typeof alice) =>
      (await app.inject({ url: `/api/friends/${alice.playerId}`, headers: viewer.headers })).json();

    expect(await profile(bob)).not.toHaveProperty('banner');
    await app.inject({
      method: 'PUT', url: '/api/rewards/equipped', headers: alice.headers, payload: { banner: 'banner-france' },
    });
    expect((await profile(bob)).banner).toEqual({ id: 'banner-france', name: 'Bannière France', imageUrl: null });

    await app.inject({
      method: 'PUT', url: '/api/players/me/visibility', headers: alice.headers, payload: { accountVisibility: 'private' },
    });
    expect(await profile(bob)).toMatchObject({ restricted: true });
    expect(await profile(bob)).not.toHaveProperty('banner');

    await follow(camille, alice);
    await follow(alice, camille);
    expect((await profile(camille)).banner).toMatchObject({ id: 'banner-france' });
  } finally {
    await app.close();
  }
});

it('liste les palettes régionales sans les enregistrer sur le compte', async () => {
  const facts = new Map<string, Partial<RewardFacts>>();
  const app = await buildTestApp({ rewardRepo: memoryRewards(facts) });
  try {
    const alice = await registerPlayer(app);
    facts.set(alice.playerId, { completedRegions: ['53'] });

    const { rewards, equipped } = (await app.inject({ url: '/api/rewards', headers: alice.headers })).json();
    expect(rewards).toContainEqual(expect.objectContaining({ id: 'palette-region-53', slot: 'palette', unlocked: true }));
    expect(rewards).toContainEqual(expect.objectContaining({ id: 'palette-region-11', unlocked: false }));
    expect(equipped).toEqual({ frame: null, banner: null });
    // La palette se choisit sur l'appareil : l'API ne l'enregistre pas.
    const response = await app.inject({
      method: 'PUT', url: '/api/rewards/equipped', headers: alice.headers, payload: { palette: 'palette-region-53' },
    });
    expect(response.statusCode).toBe(400);
  } finally {
    await app.close();
  }
});

it('liste les marqueurs de carte sans les enregistrer sur le compte', async () => {
  const facts = new Map<string, Partial<RewardFacts>>();
  const app = await buildTestApp({ rewardRepo: memoryRewards(facts) });
  try {
    const alice = await registerPlayer(app);
    facts.set(alice.playerId, { completedRegions: ['53', '84'] });

    const { rewards } = (await app.inject({ url: '/api/rewards', headers: alice.headers })).json();
    expect(rewards).toContainEqual(expect.objectContaining({ id: 'marker-regions-2', slot: 'marker', unlocked: true }));
    expect(rewards).toContainEqual(expect.objectContaining({ id: 'marker-regions-5', unlocked: false, progress: 2 }));
    // Le marqueur se choisit sur l'appareil : l'API ne l'enregistre pas.
    const response = await app.inject({
      method: 'PUT', url: '/api/rewards/equipped', headers: alice.headers, payload: { marker: 'marker-regions-2' },
    });
    expect(response.statusCode).toBe(400);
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
