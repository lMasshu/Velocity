import { expect, it } from 'vitest';
import type { AchievementRepository } from '../../core/ports/achievementRepository.js';
import { InMemoryActivityRepository } from '../repositories/inMemory/inMemoryActivityRepo.js';
import { buildTestApp, registerPlayer } from '../../test/testApp.js';

it('notifie le trophée débloqué par une sortie, une seule fois, sans auteur', async () => {
  const activityRepo = new InMemoryActivityRepository();
  const achievementRepo = {
    async readFacts(playerId: string) {
      const activities = await activityRepo.findByPlayerId(playerId);
      return { activityCount: activities.length, longestRunMeters: 0, hasAppliedRaidDamage: false };
    },
  } as unknown as AchievementRepository;
  const app = await buildTestApp({ activityRepo, achievementRepo });
  try {
    const { headers } = await registerPlayer(app);
    const run = (startedAt: string) => app.inject({
      method: 'POST',
      url: '/api/activities',
      headers,
      payload: {
        activityType: 'run',
        startedAt,
        endedAt: new Date(Date.parse(startedAt) + 1800_000).toISOString(),
        durationSeconds: 1800,
        distanceMeters: 5000,
        coordinates: [],
      },
    });
    expect((await run('2026-11-30T09:00:00.000Z')).statusCode).toBe(201);
    expect((await run('2026-12-01T09:00:00.000Z')).statusCode).toBe(201);

    const inbox = (await app.inject({ method: 'GET', url: '/api/notifications', headers })).json();
    expect(inbox).toEqual({
      unreadCount: 1,
      notifications: [{
        id: expect.any(String),
        type: 'achievement',
        createdAt: expect.any(String),
        read: false,
        data: { trophy: { id: 'first-activity', name: 'Premier pas' } },
      }],
    });
  } finally {
    await app.close();
  }
});
