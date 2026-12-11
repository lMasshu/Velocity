import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { DailyQuest } from '../../core/services/dailyQuest.js';
import { buildTestApp, registerPlayer } from '../../test/testApp.js';
import { MemoryDailyQuestRepository, newDailyQuest } from '../../core/services/dailyQuest.js';

describe('quota des défis du jour', () => {
  let app: FastifyInstance;
  const url = '/api/quests/today';
  const payload = { goal: { type: 'poi', checkpoints: [[2, 49]] }, seconds: 300 };

  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(async () => { await app.close(); });

  it('credits a successful new quest once on concurrent confirmation', async () => {
    const { headers } = await registerPlayer(app);
    const started = await app.inject({ method: 'POST', url, headers, payload: { ...payload, origin: [2, 48.99] } });
    const { quest } = started.json<{ quest: DailyQuest }>();
    const finish = () => app.inject({ method: 'PUT', url, headers, payload: {
      id: quest.id, status: 'completed', fixes: [{ coords: [2, 49], accuracy: 5, timestamp: quest.startedAt + 1 }],
    } });
    const results = await Promise.all([finish(), finish()]);
    const rewards = results.map(result => result.json().quest.xpEarned);
    expect([175, 200, 225]).toContain(rewards[0]);
    expect(rewards[1]).toBe(rewards[0]);
    const profile = await app.inject({ method: 'GET', url: '/api/players/me', headers });
    expect(profile.json().experience).toBe(rewards[0]);
  });

  it('refuses a routed reward when the checkpoints are too close to the departure', async () => {
    const { headers } = await registerPlayer(app);
    const started = await app.inject({ method: 'POST', url, headers, payload: { ...payload, origin: [2, 49] } });
    expect(started.statusCode).toBe(422);
  });

  it('exposes sport-adjusted offers with exactly one of each daily difficulty', async () => {
    const { headers } = await registerPlayer(app);
    const load = (sport: string) => app.inject({ method: 'GET', url: `/api/quests/offers?sport=${sport}`, headers });
    const bike = await load('bike');
    expect(bike.statusCode).toBe(200);
    const offers = bike.json().offers;
    expect(offers.map((offer: { difficulty: string }) => offer.difficulty).sort()).toEqual(['easy', 'hard', 'medium']);
    expect(offers.map((offer: { rewardXp: number }) => offer.rewardXp).sort()).toEqual([175, 200, 225]);
    expect(offers.every((offer: { targetMeters: number }) => offer.targetMeters >= 9600)).toBe(true);
    const run = await load('run');
    expect(run.json().offers.map((offer: { difficulty: string }) => offer.difficulty))
      .toEqual(offers.map((offer: { difficulty: string }) => offer.difficulty));
    const unknown = await load('unknown');
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toEqual({ error: 'Sport invalide pour les défis du jour.' });
  });

  it('partage le quota entre sports et refuse de valider la natation par GPS', async () => {
    const { headers } = await registerPlayer(app);
    const swim = { goal: { type: 'swim', meters: 500 }, seconds: 3600, sport: 'swim' };
    const response = await app.inject({ method: 'POST', url, headers, payload: swim });
    expect(response.statusCode).toBe(201);
    const { quest } = response.json<{ quest: DailyQuest }>();
    expect(quest.sport).toBe('swim');
    expect((await app.inject({ method: 'POST', url, headers, payload: { ...payload, sport: 'bike' } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'PUT', url, headers, payload: {
      id: quest.id, status: 'completed', fixes: [{ coords: [2, 49], accuracy: 5, timestamp: quest.startedAt + 1 }],
    } })).statusCode).toBe(422);
  });

  it('confirme 500 m importés dans le délai, même après remplacement de la tentative', async () => {
    const questRepo = new MemoryDailyQuestRepository();
    const isolatedApp = await buildTestApp({ questRepo });
    try {
      const { playerId, headers } = await registerPlayer(isolatedApp);
      const start = Date.parse('2025-01-01T12:00:00Z');
      const quest = newDailyQuest({ type: 'swim', meters: 500 }, 3600, start, 'swim');
      await questRepo.start(playerId, quest);
      await questRepo.start(playerId, newDailyQuest({ type: 'distance', meters: 3000 }, 3600, quest.expiresAt, 'run'));
      const save = (distanceMeters: number, id: string, endedAt = start + 601_000, requestHeaders = headers) =>
        isolatedApp.inject({
          method: 'POST', url: '/api/activities', headers: requestHeaders, payload: {
            activityType: 'swim', startedAt: new Date(start + 1000).toISOString(),
            endedAt: new Date(endedAt).toISOString(), durationSeconds: 600, distanceMeters,
            elevationGainMeters: 0, coordinates: [], external: { source: 'health-connect', id },
          },
        });
      expect((await save(499, 'short-swim')).statusCode).toBe(201);
      expect((await save(500, 'late-swim', quest.expiresAt + 1)).statusCode).toBe(201);
      const other = await registerPlayer(isolatedApp);
      expect((await save(500, 'other-swim', start + 601_000, other.headers)).statusCode).toBe(201);
      expect((await questRepo.get(playerId, quest.day, quest.id))?.status).toBe('active');
      const imports = await Promise.all([save(500, 'qualifying-swim'), save(500, 'qualifying-swim')]);
      expect(imports.map(({ statusCode }) => statusCode).sort()).toEqual([201, 409]);
      expect(await questRepo.get(playerId, quest.day)).toMatchObject({ id: quest.id, status: 'completed' });
      expect((await isolatedApp.inject({ method: 'POST', url, headers, payload })).statusCode).toBe(201);
    } finally {
      await isolatedApp.close();
    }
  });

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
    expect(attempts.find((entry) => entry.statusCode === 409)!.json())
      .toEqual({ error: 'Un défi est déjà en cours ou réussi aujourd’hui.' });
    const { quest } = attempts.find((entry) => entry.statusCode === 201)!.json<{ quest: DailyQuest }>();
    const other = await registerPlayer(app);
    const foreign = await app.inject({ method: 'PUT', url, headers: other.headers, payload: { id: quest.id, status: 'abandoned' } });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toEqual({ error: 'Défi introuvable.' });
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
