import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { buildApp } from './app.js';

it('signale les contributions confirmées sur le flux SSE authentifié', async () => {
  const playerId = randomUUID();
  const recordingId = randomUUID();
  const app = await buildApp({
    jwtSecret: 'secret de test du flux raid supérieur à trente-deux caractères',
    raidRepo: {
      list: async () => [],
      confirm: async () => ({
        recordingId, sequence: 0, targetRaidId: null,
        contributions: [{ raidId: randomUUID(), confirmedDamage: 5, appliedDamage: 5, raidAlreadyEnded: false }],
      }),
    },
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    const headers = { authorization: `Bearer ${app.jwt.sign({ sub: playerId })}` };
    const denied = await app.inject('/api/raids/events');
    expect(denied.statusCode).toBe(401);
    const stream = await fetch(`${url}/api/raids/events`, { headers, signal: controller.signal });
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader.read()).value).toContain(': connecté');
    const extraStreams = await Promise.all(
      Array.from({ length: 2 }, () => fetch(`${url}/api/raids/events`, { headers, signal: controller.signal })),
    );
    expect(extraStreams.map(({ status }) => status)).toEqual([200, 200]);
    const limited = await fetch(`${url}/api/raids/events`, { headers, signal: controller.signal });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: 'Trop de suivis de défis collectifs ouverts pour ce compte.' });
    const response = await app.inject({
      method: 'POST', url: '/api/raids/batches', headers,
      payload: {
        recordingId, sequence: 0, sport: 'run',
        samples: [{ recordedAt: '2026-11-30T12:00:00Z', latitude: 49, longitude: 2, period: 0, accuracyM: 5 }],
      },
    });
    expect(response.statusCode).toBe(200);
    expect((await reader.read()).value).toContain('data: raids');
  } finally {
    clearTimeout(timeout);
    controller.abort();
    await app.close();
  }
});
