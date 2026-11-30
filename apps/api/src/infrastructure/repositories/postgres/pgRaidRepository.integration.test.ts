import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { findRaidZoneIntervals } from './pgRaidSegments.js';

const url = process.env.TEST_DATABASE_URL;
const database = new URL('../../../../../../database/', import.meta.url);

describe.skipIf(!url)('stockage PostGIS des raids en direct', () => {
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
        VALUES ('Boss', 100, 100, ST_SetSRID(ST_Point(2, 49), 4326)) RETURNING id`);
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
