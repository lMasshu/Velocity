import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { DailyQuest } from '../../core/services/dailyQuest.js';
import { buildTestApp, registerPlayer } from '../../test/testApp.js';
import { MemoryDailyQuestRepository, newDailyQuest } from '../../core/services/dailyQuest.js';

describe('quota de quête quotidienne', () => {
  let app: FastifyInstance;
  const url = '/api/quests/today';
  const payload = { goal: { type: 'poi', checkpoints: [[2, 49]] }, seconds: 300 };

  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(async () => { await app.close(); });

  it('confirme une preuve reçue un autre jour et conserve le quota courant', async () => {
    const questRepo = new MemoryDailyQuestRepository();
    const isolatedApp = await buildTestApp({ questRepo });
    try {
      const { headers, playerId } = await registerPlayer(isolatedApp);
      const start = Date.parse('2025-01-01T12:00:00Z');
      const quest = newDailyQuest({ type: 'poi', checkpoints: [[2, 49]] }, 300, start);
      await questRepo.start(playerId, quest);
      await questRepo.start(playerId, newDailyQuest(quest.goal, 300, start + 301_000));
      const finish = () => isolatedApp.inject({
        method: 'PUT', url, headers, payload: {
          id: quest.id, day: quest.day, status: 'completed',
          fixes: [{ coords: [2, 49], accuracy: 5, timestamp: start + 1000 }],
        },
      });
      expect((await finish()).statusCode).toBe(200);
      expect((await finish()).statusCode).toBe(200);
      expect((await isolatedApp.inject({ method: 'GET', url, headers })).json()).toEqual({ quest: null });
    } finally {
      await isolatedApp.close();
    }
  });

  it('refuse une boucle dont les étapes se confondent avec l’arrivée', async () => {
    const { headers } = await registerPlayer(app);
    const response = await app.inject({
      method: 'POST', url, headers,
      payload: { seconds: 300, goal: { type: 'loop', checkpoints: [[2, 49], [2, 49]] } },
    });
    expect(response.statusCode).toBe(422);
  });

  it('n’autorise qu’une tentative active et libère le quota après abandon', async () => {
    const { headers } = await registerPlayer(app);
    const start = () => app.inject({ method: 'POST', url, headers, payload });
    const attempts = await Promise.all([start(), start()]);
    expect(attempts.map((entry) => entry.statusCode).sort()).toEqual([201, 409]);
    const { quest } = attempts.find((entry) => entry.statusCode === 201)!.json<{ quest: DailyQuest }>();
    const other = await registerPlayer(app);
    const foreign = await app.inject({ method: 'PUT', url, headers: other.headers, payload: { id: quest.id, status: 'abandoned' } });
    expect(foreign.statusCode).toBe(404);
    const abandon = await app.inject({ method: 'PUT', url, headers, payload: { id: quest.id, status: 'abandoned' } });
    expect(abandon.statusCode).toBe(200);
    expect((await start()).statusCode).toBe(201);
  });

  it('exige des relevés valides et consomme le quota une seule fois', async () => {
    const { headers } = await registerPlayer(app);
    const start = () => app.inject({ method: 'POST', url, headers, payload });
    const { quest } = (await start()).json<{ quest: DailyQuest }>();
    const finish = (timestamp: number, coords: number[]) => app.inject({
      method: 'PUT', url, headers, payload: { id: quest.id, status: 'completed', fixes: [{ coords, accuracy: 5, timestamp }] },
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect((await finish(quest.startedAt, [2, 49])).statusCode).toBe(422);
    expect((await finish(quest.startedAt + 1, [3, 49])).statusCode).toBe(422);
    const retries = await Promise.all([finish(quest.startedAt + 1, [2, 49]), finish(quest.startedAt + 1, [2, 49])]);
    expect(retries.map((result) => result.statusCode)).toEqual([200, 200]);
    expect((await start()).statusCode).toBe(409);
    expect((await app.inject({ method: 'GET', url, headers })).json()).toMatchObject({ quest: { status: 'completed' } });
  });
});
