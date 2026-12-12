import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { findRaidZoneIntervals, findRaidZoneIntervalsBatch } from './pgRaidSegments.js';
import { PgLiveRaids } from './pgLiveRaids.js';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../../http/app.js';

const url = process.env.TEST_DATABASE_URL;
const database = new URL('../../../../../../database/', import.meta.url);

describe.skipIf(!url)('stockage PostGIS des raids en direct', () => {
  it('confirme des contributions concurrentes une seule fois et conserve les PV à zéro', async () => {
    const pool = new pg.Pool({ connectionString: url });
    const playerIds: string[] = [];
    let raidId: string | undefined;
    try {
      for (const id of [randomUUID(), randomUUID()]) {
        await pool.query(`INSERT INTO players (id, username, email, password_hash)
          VALUES ($1::uuid, $1::uuid::text, $1::uuid::text || '@test.example', 'hash')`, [id]);
        playerIds.push(id);
      }
      const created = await pool.query(`INSERT INTO raids
        (name, max_health, current_health, location, opens_at)
        VALUES ('Test direct', 2, 2, ST_SetSRID(ST_Point(2,49),4326), now() - interval '1 hour') RETURNING id`);
      raidId = created.rows[0].id;
      const base = { latitude: 49, accuracyM: 4, period: 0 };
      const batch = {
        recordingId: randomUUID(), sequence: 0, sport: 'run' as const,
        samples: [
          { ...base, longitude: 2, recordedAt: new Date(Date.now() - 20_000).toISOString() },
          { ...base, longitude: 2.0004, recordedAt: new Date(Date.now() - 10_000).toISOString() },
        ],
      };
      expect(await findRaidZoneIntervals(pool, batch.samples[0], batch.samples[1])).toHaveLength(1);
      // Une requête pour tout le lot : résultats rendus segment par segment, dans l'ordre.
      const inside = { start: batch.samples[0], end: batch.samples[1] };
      const outside = {
        start: { ...batch.samples[0], longitude: 10 }, end: { ...batch.samples[1], longitude: 10.0004 },
      };
      const grouped = await findRaidZoneIntervalsBatch(pool, [inside, outside, inside]);
      expect(grouped.map((intervals) => intervals.length)).toEqual([1, 0, 1]);
      expect(grouped[2]).toEqual(grouped[0]);
      expect(grouped[0]).toEqual(await findRaidZoneIntervals(pool, inside.start, inside.end));
      expect(await findRaidZoneIntervalsBatch(pool, [])).toEqual([]);
      const repo = new PgLiveRaids(pool);
      const app = await buildApp({ jwtSecret: 'secret de test du raid supérieur à trente-deux caractères', raidRepo: repo });
      const headers = (id: string) => ({ authorization: `Bearer ${app.jwt.sign({ sub: id })}` });
      let results;
      try {
        expect((await app.inject({ method: 'POST', url: '/api/raids/batches', payload: batch })).statusCode).toBe(401);
        const responses = await Promise.all(playerIds.map((id) => app.inject({
          method: 'POST', url: '/api/raids/batches', payload: batch, headers: headers(id),
        })));
        expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
        results = responses.map((response) => response.json<NonNullable<Awaited<ReturnType<PgLiveRaids['confirm']>>>>());
        const detail = await app.inject({ url: `/api/raids/${raidId}`, headers: headers(playerIds[0]) });
        expect(detail.json()).toMatchObject({ status: 'completed', currentHealth: 0, personalDamage: 2 });
      } finally {
        await app.close();
      }
      expect(results.flatMap((receipt) => receipt?.contributions ?? []).map((item) => item.appliedDamage).sort())
        .toEqual([0, 2]);
      expect(await repo.confirm(playerIds[0], batch)).toEqual(results[0]);
      expect(await repo.confirm(playerIds[0], { ...batch, samples: batch.samples.slice(0, 1) })).toBeNull();
      expect((await pool.query('SELECT current_health, status FROM raids WHERE id=$1', [raidId])).rows)
        .toEqual([{ current_health: '0', status: 'completed' }]);

      const ended = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
      await pool.query(`UPDATE raids SET opens_at=$2::timestamptz - interval '1 day',
        finished_at=$2 WHERE id=$1`, [raidId, ended]);
      const late = await repo.confirm(playerIds[0], {
        ...batch,
        recordingId: randomUUID(),
        samples: batch.samples.map((point, index) => ({
          ...point,
          recordedAt: new Date(ended.getTime() - (2 - index) * 10_000).toISOString(),
        })),
      });
      expect(late).toMatchObject({ expiredContribution: true, contributions: [] });
    } finally {
      if (raidId) await pool.query('DELETE FROM raids WHERE id=$1', [raidId]);
      await pool.query('DELETE FROM players WHERE id=ANY($1::uuid[])', [playerIds]);
      await pool.end();
    }
  });

  it('coupe une portion à la frontière et à la fin du raid', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query(`INSERT INTO raids
        (name, max_health, current_health, location, territory, opens_at, expires_at)
        VALUES ('Test frontière', 100, 100, ST_SetSRID(ST_Point(2, 49), 4326),
          ST_Multi(ST_MakeEnvelope(2, 48, 3, 50, 4326)),
          '2026-01-01T00:00:00Z', '2026-01-01T00:00:08Z')`);
      const point = { latitude: 49, accuracyM: 5, period: 0 };
      const intervals = await findRaidZoneIntervals(client,
        { ...point, longitude: 1.999, recordedAt: '2026-01-01T00:00:00Z' },
        { ...point, longitude: 2.001, recordedAt: '2026-01-01T00:00:10Z' });
      expect(intervals).toHaveLength(1);
      expect(intervals[0].from).toBeCloseTo(0.5);
      expect(intervals[0].to).toBeCloseTo(0.8);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });

  it.each(['init', 'migration'] as const)('conserve la contribution sans activité (%s)', async (mode) => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query('CREATE SCHEMA raid_test');
      await client.query('SET LOCAL search_path TO raid_test, public');
      const init = await readFile(new URL('init.sql', database), 'utf8');
      await client.query(mode === 'init' ? init : init.split('-- Raids en direct')[0]);
      const player = await client.query(`INSERT INTO players (username, email, password_hash)
        VALUES ('runner', 'runner@test.example', 'hash') RETURNING id`);
      const playerId = player.rows[0].id;
      const raid = await client.query(`INSERT INTO raids (name, max_health, current_health, location)
        VALUES ('Défi du parc', 100, 100, ST_SetSRID(ST_Point(2, 49), 4326)) RETURNING id`);
      if (mode === 'migration') {
        await client.query(await readFile(new URL('migrations/008_live_raids.sql', database), 'utf8'));
      }
      const activity = await client.query(`INSERT INTO activities (player_id, activity_type, started_at)
        VALUES ($1, 'run', now()) RETURNING id`, [playerId]);
      const recordingId = activity.rows[0].id;
      await client.query(`INSERT INTO raid_recordings (player_id, recording_id, sport)
        VALUES ($1, $2, 'run')`, [playerId, recordingId]);
      await client.query(`INSERT INTO raid_batches (player_id, recording_id, sequence, payload_hash, receipt)
        VALUES ($1, $2, 0, 'hash', '{}')`, [playerId, recordingId]);
      await client.query(`INSERT INTO raid_contributions
        (player_id, recording_id, sequence, raid_id, confirmed_damage, applied_damage)
        VALUES ($1, $2, 0, $3, 10, 10)`, [playerId, recordingId, raid.rows[0].id]);
      await client.query('DELETE FROM activities WHERE id = $1', [recordingId]);
      expect((await client.query('SELECT confirmed_damage FROM raid_contributions')).rows)
        .toEqual([{ confirmed_damage: '10' }]);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });
});
