import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { AchievementFacts, ClaimReceipt } from '../../core/services/achievements.js';
import { buildTestApp, registerPlayer, type TestSession } from '../../test/testApp.js';

it('garde la collection privée et rejoue un reçu sans nouveau crédit', async () => {
  const receipts = new Map<string, ClaimReceipt>();
  const activityCounts = new Map<string, number>();
  const selections = new Map<string, string[]>();
  const app = await buildTestApp({
    achievementRepo: {
      async readFeaturedIds(id: string) { return selections.get(id) ?? []; },
      async saveFeaturedIds(id: string, ids: string[]) { selections.set(id, ids); },
      async readFacts(playerId) {
        return { activityCount: activityCounts.get(playerId) ?? 0, longestRunMeters: 0,
          questsCompleted: 0, hasAppliedRaidDamage: false };
      },
      async listClaims(playerId) {
        const receipt = receipts.get(playerId);
        return new Map(receipt ? [[receipt.achievementId, receipt]] : []);
      },
      async claim(playerId, achievementId, xpAwarded) {
        const receipt = { achievementId, xpAwarded, claimedAt: new Date() };
        receipts.set(playerId, receipt);
        return { ...receipt, newlyClaimed: true };
      },
    },
  });
  try {
    const url = '/api/players/me/achievements';
    const alice = await registerPlayer(app);
    const bob = await registerPlayer(app);
    activityCounts.set(alice.playerId, 1);
    const save = (achievementIds: string[]) => app.inject({
      method: 'PUT', url: '/api/players/me/featured-achievements', headers: alice.headers,
      payload: { achievementIds },
    });
    expect((await save(['first-activity'])).statusCode).toBe(200);
    expect((await save(['first-activity', 'first-activity'])).statusCode).toBe(400);
    expect((await save(['first-activity', 'ten-activities', 'run-distance', 'first-quest'])).statusCode).toBe(400);
    expect((await save(['inconnu'])).statusCode).toBe(400);
    expect((await save(['run-distance'])).statusCode).toBe(409);
    const profileUrl = `/api/friends/${alice.playerId}`;
    expect((await app.inject({ url: profileUrl, headers: bob.headers })).json().featuredAchievements)
      .toEqual([{
        id: 'first-activity', name: 'Premier pas', rarity: null, description: 'Enregistrer une activité.',
      }]);
    activityCounts.set(alice.playerId, 25);
    expect((await save(['activity-count'])).json().featuredAchievements).toEqual([
      expect.objectContaining({ id: 'activity-count', tierId: 'twenty-five-activities' }),
    ]);
    expect((await app.inject({ url: profileUrl, headers: bob.headers })).json().featuredAchievements)
      .toEqual([expect.objectContaining({ id: 'activity-count', tierId: 'twenty-five-activities' })]);
    activityCounts.set(alice.playerId, 1);
    const privateProfile = await app.inject({
      method: 'PUT', url: '/api/players/me/visibility', headers: alice.headers,
      payload: { accountVisibility: 'private' },
    });
    expect(privateProfile.statusCode).toBe(200);
    expect((await app.inject({ url: profileUrl, headers: bob.headers })).json())
      .not.toHaveProperty('featuredAchievements');
    expect((await save([])).json()).toEqual({ achievementIds: [], featuredAchievements: [] });
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect((await app.inject({ url, headers: bob.headers })).json().achievements)
      .toContainEqual(expect.objectContaining({ id: 'first-activity', status: 'locked' }));
    const claimUrl = `${url}/first-activity/claim`;
    expect((await app.inject({ method: 'POST', url: claimUrl, headers: bob.headers })).statusCode).toBe(409);
    const first = await app.inject({ method: 'POST', url: claimUrl, headers: alice.headers });
    expect(first.json()).toMatchObject({ xpAwarded: 50, newlyClaimed: true });
    activityCounts.delete(alice.playerId);
    const retry = await app.inject({ method: 'POST', url: claimUrl, headers: alice.headers });
    expect(retry.json()).toEqual({ ...first.json(), newlyClaimed: false });
  } finally {
    await app.close();
  }
});

it('partage les trophées et exploits d’un joueur avec ses abonnés, sans sa progression', async () => {
  const facts = new Map<string, AchievementFacts>();
  const app = await buildTestApp({
    achievementRepo: {
      async readFacts(playerId) {
        return facts.get(playerId) ?? { activityCount: 0, longestRunMeters: 0, hasAppliedRaidDamage: false };
      },
      async listClaims() {
        return new Map();
      },
      async claim() {
        throw new Error('non utilisé');
      },
      async readFeaturedIds() {
        throw new Error('non utilisé');
      },
      async saveFeaturedIds() {
        throw new Error('non utilisé');
      },
    },
  });
  try {
    const [alice, bob] = await Promise.all([registerPlayer(app), registerPlayer(app)]);
    facts.set(bob.playerId, {
      activityCount: 12, longestRunMeters: 10_500, consecutiveWeeks: 3, questsCompleted: 4,
      hasAppliedRaidDamage: false,
    });
    const url = (target: TestSession | string) =>
      `/api/friends/${typeof target === 'string' ? target : target.playerId}/achievements`;
    const view = (viewer: TestSession, target: TestSession | string = bob) =>
      app.inject({ url: url(target), headers: viewer.headers });
    const follow = async (from: TestSession, to: TestSession) =>
      expect((await app.inject({ method: 'PUT', url: `/api/friends/${to.playerId}`, headers: from.headers }))
        .statusCode).toBe(204);

    expect((await app.inject({ url: url(bob) })).statusCode).toBe(401);
    expect((await view(alice)).statusCode).toBe(403);

    await follow(alice, bob);
    const shown = await view(alice);
    expect(shown.statusCode).toBe(200);
    expect(shown.headers['cache-control']).toBe('no-store');
    const showcase = shown.json();
    expect(Object.keys(showcase).sort()).toEqual(['collectionSize', 'exploits', 'trophies']);
    expect(showcase.trophies.map(({ id }: { id: string }) => id)).toEqual([
      // Peu commune, puis les communes par nom : Apprenti, Le rythme, Premier pas, Régulier.
      'first-run-10k', 'first-quest', 'two-weeks', 'first-activity', 'ten-activities',
    ]);
    expect(Object.keys(showcase.trophies[0]).sort()).toEqual(['description', 'id', 'name', 'rarity', 'sport']);
    expect(showcase.exploits).toEqual({
      longestDistance: null, biggestClimb: null, bestWeeklyStreak: 3, questsCompleted: 4,
    });

    // Compte privé : un abonné qui n'est pas suivi en retour ne voit plus rien.
    const privateAccount = await app.inject({
      method: 'PUT', url: '/api/players/me/visibility', headers: bob.headers,
      payload: { accountVisibility: 'private' },
    });
    expect(privateAccount.statusCode).toBe(200);
    expect((await view(alice)).statusCode).toBe(403);
    await follow(bob, alice);
    expect((await view(alice)).statusCode).toBe(200);

    expect((await view(alice, alice)).statusCode).toBe(400);
    expect((await view(alice, 'pas-un-uuid')).statusCode).toBe(400);
    expect((await view(alice, randomUUID())).statusCode).toBe(404);
    const block = await app.inject({ method: 'POST', url: `/api/players/${alice.playerId}/block`, headers: bob.headers });
    expect(block.statusCode).toBe(204);
    expect((await view(alice)).statusCode).toBe(404);
    expect((await view(bob, alice)).statusCode).toBe(404);
  } finally {
    await app.close();
  }
});

it('signale des trophées indisponibles sans dépôt d’accomplissements', async () => {
  const app = await buildTestApp();
  try {
    const [alice, bob] = await Promise.all([registerPlayer(app), registerPlayer(app)]);
    await app.inject({ method: 'PUT', url: `/api/friends/${bob.playerId}`, headers: alice.headers });
    const response = await app.inject({ url: `/api/friends/${bob.playerId}/achievements`, headers: alice.headers });
    expect(response.statusCode).toBe(503);
  } finally {
    await app.close();
  }
});

it('limite les appels à la vitrine par compte, indépendamment de l’adresse IP', async () => {
  const app = await buildTestApp();
  try {
    const [alice, bob] = await Promise.all([registerPlayer(app), registerPlayer(app)]);
    const url = `/api/friends/${bob.playerId}/achievements`;
    for (let i = 0; i < 30; i++) {
      expect((await app.inject({ url, headers: alice.headers })).statusCode).toBe(503);
    }
    expect((await app.inject({ url, headers: alice.headers })).statusCode).toBe(429);
    expect((await app.inject({ url, headers: bob.headers })).statusCode).toBe(400);
  } finally {
    await app.close();
  }
});
