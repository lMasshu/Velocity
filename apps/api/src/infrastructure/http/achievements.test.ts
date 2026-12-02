import { expect, it } from 'vitest';
import type { ClaimReceipt } from '../../core/services/achievements.js';
import { buildTestApp, registerPlayer } from '../../test/testApp.js';

it('garde la collection privée et rejoue un reçu sans nouveau crédit', async () => {
  const receipts = new Map<string, ClaimReceipt>();
  const activityCounts = new Map<string, number>();
  const app = await buildTestApp({
    achievementRepo: {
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
