import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { raidCycleAt } from '../../../core/services/raidCycle.js';
import { PgRaidCycles } from './pgRaidCycles.js';
import { PgLiveRaids } from './pgLiveRaids.js';
import { PgRaidQueue } from './pgRaidQueue.js';
import { PgAdminRepository } from './pgAdminRepo.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('cycles de raid PostGIS', () => {
  it('ouvre un raid par territoire et par cycle, crédite le même dégât et protège les bonus contre le rejeu', async () => {
    const schema = `raid_cycles_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Pool({ connectionString: url });
    const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema},public` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(await readFile(new URL('../../../../../../database/init.sql', import.meta.url), 'utf8'));
      const cycles = new PgRaidCycles(pool);
      await cycles.installDefaults();
      const now = new Date();
      await Promise.all([cycles.reconcile(now), cycles.reconcile(now)]);
      const repo = new PgLiveRaids(pool);
      const code = await repo.locateRegion(2.3522, 48.8566);
      expect(code).toBe('11');
      const valid = await pool.query(`SELECT count(*)::integer AS count FROM raid_cycle_configs
        WHERE ST_IsValid(territory) AND NOT ST_IsEmpty(territory)`);
      expect(valid.rows[0].count).toBe(14);
      const active = await pool.query(`SELECT count(*)::integer AS count FROM raids
        WHERE opens_at <= $1 AND expires_at > $1`, [now]);
      expect(active.rows[0].count).toBe(14);
      await pool.query(`UPDATE raid_cycle_configs SET max_health = 10, reward_xp = 10 WHERE code = 'national'`);
      await cycles.reconcile(now);
      const bosses = await pool.query<{ id: string; reward_xp: number }>(`UPDATE raids SET current_health = 1
        WHERE cycle_code IN ('national', '11') AND opens_at <= $1 AND expires_at > $1
        RETURNING id, reward_xp`, [now]);
      expect(bosses.rows.map(({ reward_xp }) => reward_xp).sort()).toEqual([150, 500]);
      const { rows: players } = await pool.query<{ id: string }>(`INSERT INTO players (username, email, password_hash)
        VALUES ('runner_a', 'a@test.example', 'hash'), ('runner_b', 'b@test.example', 'hash') RETURNING id`);
      const sample = { latitude: 48.8566, accuracyM: 4, period: 0 };
      const { rows: [event] } = await pool.query<{ id: string }>(`
        INSERT INTO raids (name, max_health, current_health, location, radius_meters, opens_at, expires_at)
        VALUES ('Événement', 1000, 1000, ST_SetSRID(ST_MakePoint(2.3522, 48.8566), 4326),
          1000, $1, $2) RETURNING id
      `, [new Date(+now - 60_000), new Date(+now + 500)]);
      await cycles.reconcile(now);
      expect((await pool.query('SELECT status FROM raids WHERE id = $1', [event.id])).rows[0].status).toBe('active');
      const batch = {
        recordingId: randomUUID(), sequence: 0, sport: 'run' as const,
        samples: [
          { ...sample, longitude: 2.3522, recordedAt: new Date(+now - 20_000).toISOString() },
          { ...sample, longitude: 2.3526, recordedAt: new Date(+now - 10_000).toISOString() },
        ],
      };
      const receipts = await Promise.all(players.map(({ id }) => repo.confirm(id, batch, now)));
      for (const receipt of receipts) {
         expect(receipt?.contributions).toHaveLength(3);
         expect(receipt?.contributions.find(({ raidId }) => raidId === event.id)?.confirmedDamage).toBeGreaterThan(0);
         const recurring = receipt!.contributions.filter(({ raidId }) => raidId !== event.id);
         expect(recurring[0].confirmedDamage).toBe(recurring[1].confirmedDamage);
      }
      expect(await repo.confirm(players[0].id, batch, now)).toEqual(receipts[0]);
      const xp = await pool.query('SELECT experience FROM players ORDER BY username');
      expect(xp.rows).toEqual([{ experience: 650 }, { experience: 650 }]);
      expect((await pool.query('SELECT count(*)::integer AS count FROM raid_reward_receipts')).rows[0].count).toBe(4);
      const afterVictory = Date.now() + 1000;
      const afterVictoryReceipt = await repo.confirm(players[0].id, {
        ...batch,
        recordingId: randomUUID(),
        samples: batch.samples.map((point, index) => ({
          ...point, recordedAt: new Date(afterVictory + index * 10_000).toISOString(),
        })),
      }, new Date(afterVictory + 11_000));
      expect(afterVictoryReceipt?.contributions).toEqual([]);

      const rollover = raidCycleAt(now, 'regional').closesAt;
      const dashboard = new PgAdminRepository(pool);
      expect(await dashboard.updateRaidCycle('53', 12345, 321)).toBe(true);
      await cycles.reconcile(rollover);
      const { rows: balances } = await pool.query(
        `SELECT max_health::integer, reward_xp FROM raids WHERE cycle_code = '53'
         AND (opens_at = $1 OR expires_at = $1) ORDER BY opens_at`, [rollover],
      );
      expect(balances).toEqual([
        { max_health: 250000, reward_xp: 150 },
        { max_health: 12345, reward_xp: 321 },
      ]);
      const { rows: weeks } = await pool.query<{ id: string }>(
        `SELECT id FROM raids WHERE cycle_code = '53' AND (opens_at = $1 OR expires_at = $1)
         ORDER BY opens_at`, [rollover],
      );
      expect(weeks).toHaveLength(2);
      const crossing = {
        ...batch,
        recordingId: randomUUID(),
        samples: [
          { ...sample, latitude: 48.111, longitude: -1.680, recordedAt: new Date(+rollover - 5000).toISOString() },
          { ...sample, latitude: 48.111, longitude: -1.6795, recordedAt: new Date(+rollover + 5000).toISOString() },
        ],
      };
      const late = await repo.confirm(players[0].id, crossing, new Date(+rollover + 60_000));
      expect(late?.contributions.map(({ raidId }) => raidId)).toEqual(expect.arrayContaining(weeks.map(({ id }) => id)));
      const expired = await repo.confirm(players[0].id, { ...crossing, recordingId: randomUUID() },
        new Date(+rollover + 24 * 60 * 60 * 1000));
      expect(expired?.expiredContribution).toBe(true);
      expect(expired?.contributions.map(({ raidId }) => raidId)).not.toContain(weeks[0].id);
      expect(expired?.contributions.map(({ raidId }) => raidId)).toContain(weeks[1].id);

      const missedCycle = raidCycleAt(new Date(+now - 15 * 24 * 60 * 60 * 1000), 'regional');
      const queuedBatch = {
        ...crossing,
        recordingId: randomUUID(),
        samples: crossing.samples.map((point, index) => ({
          ...point, recordedAt: new Date(+missedCycle.closesAt - (2 - index) * 10_000).toISOString(),
        })),
      };
      const queue = new PgRaidQueue(pool);
      const queued = await queue.accept(players[0].id, queuedBatch);
      expect(queued?.status).toBe('pending');
      await pool.query('UPDATE raid_jobs SET received_at = $2 WHERE id = $1',
        [queued!.batchId, new Date(+missedCycle.closesAt + 60_000)]);
      await queue.process(queued!.batchId, repo.confirm.bind(repo));
      const historicalRaid = await pool.query<{ id: string }>(
        `SELECT id FROM raids WHERE cycle_code = '53' AND expires_at = $1`, [missedCycle.closesAt],
      );
      expect(historicalRaid.rows).toHaveLength(1);
      const queuedReceipt = await queue.get(players[0].id, queued!.batchId);
      expect(queuedReceipt).toMatchObject({
        status: 'confirmed',
        receipt: { contributions: expect.arrayContaining([expect.objectContaining({ raidId: historicalRaid.rows[0].id })]) },
      });
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }, 20_000);
});
