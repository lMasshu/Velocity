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
