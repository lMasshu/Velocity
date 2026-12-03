import { expect, it } from 'vitest';
import type { ClaimReceipt } from '../../core/services/achievements.js';
import { buildTestApp, registerPlayer } from '../../test/testApp.js';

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
