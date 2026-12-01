import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect, it } from 'vitest';
import type { RaidBatch } from '../../../core/ports/raidRepository.js';
import { PgLiveRaids } from './pgLiveRaids.js';
import { PgRaidQueue } from './pgRaidQueue.js';

const url = process.env.TEST_DATABASE_URL;
it.skipIf(!url)('persiste les lots, ordonnance les séquences et rejoue le reçu sans GPS', async () => {
  const pool = new pg.Pool({ connectionString: url });
  const player = randomUUID();
  const jobs = new PgRaidQueue(pool);
  const raids = new PgLiveRaids(pool);
  try {
    await pool.query(`INSERT INTO players (id, username, email, password_hash)
      VALUES ($1::uuid,$1::uuid::text,$1::uuid::text || '@test.example','test')`, [player]);
    const batch: RaidBatch = {
      recordingId: randomUUID(), sequence: 0, sport: 'run',
      samples: [{ longitude: 0, latitude: 0, recordedAt: new Date().toISOString(), accuracyM: 5, period: 0 }],
    };
    expect(await jobs.accept(player, { ...batch, sequence: 1 })).toBeNull();
    const first = (await jobs.accept(player, batch))!;
    const second = (await jobs.accept(player, { ...batch, sequence: 1 }))!;
    expect(first.status).toBe('pending');
    expect(await jobs.accept(player, batch)).toEqual(first);
    expect(await jobs.accept(player, { ...batch, sport: 'bike' })).toBeNull();
    expect(await jobs.get(randomUUID(), first.batchId)).toBeNull();
    const ready = await jobs.claim();
    expect(ready).toContain(first.batchId);
    expect(ready).not.toContain(second.batchId);
    const confirm = raids.confirm.bind(raids);
    await Promise.all([jobs.process(first.batchId, confirm), jobs.process(first.batchId, confirm)]);
    expect(await jobs.get(player, first.batchId)).toMatchObject({ status: 'confirmed', receipt: { sequence: 0 } });
    expect((await pool.query('SELECT payload FROM raid_jobs WHERE id=$1', [first.batchId])).rows[0].payload).toBeNull();
    expect(await jobs.claim()).toContain(second.batchId);
    await jobs.retry(second.batchId, new Error('panne transitoire'));
    expect(await jobs.claim()).not.toContain(second.batchId);
  } finally {
    await pool.query('DELETE FROM players WHERE id=$1', [player]);
    await pool.end();
  }
});

it.skipIf(!url)('reprend un lot durable avec une nouvelle connexion sans infliger deux fois les dégâts', async () => {
  const producer = new pg.Pool({ connectionString: url });
  const consumer = new pg.Pool({ connectionString: url });
  const player = randomUUID();
  const raid = randomUUID();
  try {
    await producer.query(`INSERT INTO players (id, username, email, password_hash)
      VALUES ($1::uuid, $1::uuid::text, $1::uuid::text || '@test.example', 'test')`, [player]);
    await producer.query(`INSERT INTO raids (id, name, max_health, current_health, location, opens_at)
      VALUES ($1, 'Reprise du raid', 1000, 1000, ST_SetSRID(ST_Point(3, 45), 4326), now() - interval '1 hour')`, [raid]);
    const now = Date.now();
    const batch: RaidBatch = {
      recordingId: randomUUID(), sequence: 0, sport: 'run',
      samples: [3, 3.0004].map((longitude, index) => ({
        longitude, latitude: 45, accuracyM: 4, period: 0,
        recordedAt: new Date(now - (2 - index) * 10_000).toISOString(),
      })),
    };
    const accepted = await new PgRaidQueue(producer).accept(player, batch);
    if (!accepted) throw new Error('Le lot de recette doit être accepté');
    expect(accepted.status).toBe('pending');
    const queue = new PgRaidQueue(consumer);
    const raids = new PgLiveRaids(consumer);
    expect(await queue.claim()).toContain(accepted.batchId);
    await queue.process(accepted.batchId, raids.confirm.bind(raids));
    const confirmed = await queue.get(player, accepted.batchId);
    expect(confirmed).toMatchObject({ status: 'confirmed' });
    const readHealth = async () => Number((await consumer.query(
      'SELECT current_health FROM raids WHERE id=$1', [raid],
    )).rows[0].current_health);
    const health = await readHealth();
    expect(health).toBeLessThan(1000);
    expect(await queue.accept(player, batch)).toEqual(confirmed);
    await queue.process(accepted.batchId, raids.confirm.bind(raids));
    expect(await readHealth()).toBe(health);
  } finally {
    await producer.query('DELETE FROM players WHERE id=$1', [player]);
    await producer.query('DELETE FROM raids WHERE id=$1', [raid]);
    await Promise.all([producer.end(), consumer.end()]);
  }
});
