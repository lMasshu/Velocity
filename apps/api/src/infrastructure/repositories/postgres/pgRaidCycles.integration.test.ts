import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { raidCycleAt } from '../../../core/services/raidCycle.js';
import { PgRaidCycles } from './pgRaidCycles.js';
import { PgLiveRaids } from './pgLiveRaids.js';
import { PgRaidQueue } from './pgRaidQueue.js';
import { PgAdminRepository } from './pgAdminRepo.js';
import { PgNotificationRepository } from './pgNotificationRepo.js';
import { PgPushRepository } from './pgPushRepo.js';
import { raidRegionGeometries } from './raidRegionGeometries.js';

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

  it('annonce chaque défi collectif aux joueurs de son territoire et sa réussite à ceux qui ont contribué', async () => {
    const schema = `raid_notices_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Pool({ connectionString: url });
    const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema},public` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(await readFile(new URL('../../../../../../database/init.sql', import.meta.url), 'utf8'));
      const cycles = new PgRaidCycles(pool);
      await cycles.installDefaults();
      const { rows: players } = await pool.query<{ id: string; username: string }>(`
        INSERT INTO players (username, email, password_hash, account_status) VALUES
          ('parisien', 'p@test.example', 'hash', 'active'),
          ('breton', 'b@test.example', 'hash', 'active'),
          ('sans_gps', 's@test.example', 'hash', 'active'),
          ('banni', 'x@test.example', 'hash', 'banned')
        RETURNING id, username`);
      const id = (name: string) => players.find(({ username }) => username === name)!.id;
      const run = (player: string, startedAt: string, longitude: number, latitude: number) => pool.query(`
        INSERT INTO activities (player_id, activity_type, started_at, duration_seconds, distance_meters, track)
        VALUES ($1, 'run', $2, 600, 1000, ST_SetSRID(ST_MakeLine(
          ST_MakePoint($3, $4), ST_MakePoint($3 + 0.001, $4)), 4326))`,
      [id(player), startedAt, longitude, latitude]);
      await run('parisien', '2026-11-01T08:00:00Z', 2.3522, 48.8566);
      // Seule la dernière sortie compte : le joueur parti de Paris court désormais à Rennes.
      await run('breton', '2026-10-01T08:00:00Z', 2.3522, 48.8566);
      await run('breton', '2026-11-01T08:00:00Z', -1.68, 48.111);
      await run('banni', '2026-11-01T08:00:00Z', 2.3522, 48.8566);
      const push = new PgPushRepository(pool);
      for (const player of players) {
        await push.setPreferences(player.id, { raids: true });
        await push.associate(player.id, randomUUID(), {
          token: player.username, secret: 'a'.repeat(64), channels: ['raids'],
          bindingId: null, nextBindingId: randomUUID(),
        });
      }

      const now = new Date();
      await Promise.all([cycles.reconcile(now), cycles.reconcile(now)]);
      await cycles.reconcile(now);
      const notices = async (type: string) => (await pool.query<{ username: string; boss: string; national: boolean }>(`
        SELECT p.username, n.payload->>'bossName' AS boss, (n.payload->>'national')::boolean AS national
        FROM notifications n JOIN players p ON p.id = n.player_id
        WHERE n.type = $1 ORDER BY p.username, national`, [type])).rows;
      const national = (await pool.query<{ name: string }>(
        `SELECT name FROM raids WHERE cycle_code = 'national' AND expires_at > $1`, [now])).rows[0].name;
      const regional = async (code: string) => (await pool.query<{ name: string }>(
        `SELECT name FROM raids WHERE cycle_code = $1 AND expires_at > $2`, [code, now])).rows[0].name;
      expect(await notices('raid_started')).toEqual([
        { username: 'breton', boss: await regional('53'), national: false },
        { username: 'breton', boss: national, national: true },
        { username: 'parisien', boss: await regional('11'), national: false },
        { username: 'parisien', boss: national, national: true },
        { username: 'sans_gps', boss: national, national: true },
      ]);
      const emitted: [string, string][] = [];
      await push.dispatch({ send: async (token, data) => {
        emitted.push([token, data.eventId]);
        return { kind: 'accepted' };
      } });
      expect(emitted.map(([token]) => token).sort())
        .toEqual(['breton', 'breton', 'parisien', 'parisien', 'sans_gps']);

      await pool.query(`UPDATE raids SET current_health = 1
        WHERE cycle_code = 'national' AND opens_at <= $1 AND expires_at > $1`, [now]);
      const sample = { latitude: 48.8566, accuracyM: 4, period: 0 };
      const batch = (recordingId: string) => ({
        recordingId, sequence: 0, sport: 'run' as const,
        samples: [
          { ...sample, longitude: 2.3522, recordedAt: new Date(+now - 20_000).toISOString() },
          { ...sample, longitude: 2.3526, recordedAt: new Date(+now - 10_000).toISOString() },
        ],
      });
      const repo = new PgLiveRaids(pool);
      const first = batch(randomUUID());
      await repo.confirm(id('parisien'), first, now);
      await repo.confirm(id('parisien'), first, now);
      await repo.confirm(id('parisien'), batch(randomUUID()), now);
      const { rows: won } = await pool.query(`
        SELECT player_id, payload FROM notifications WHERE type = 'raid_defeated'`);
      expect(won).toEqual([{
        player_id: id('parisien'),
        payload: { raidId: expect.any(String), bossName: national, xp: 500 },
      }]);
      const { rows: trophies } = await pool.query(`
        SELECT player_id, payload FROM notifications WHERE type = 'achievement'`);
      expect(trophies).toEqual([{
        player_id: id('parisien'),
        payload: { trophy: { id: 'first-raid-hit', name: 'Première contribution collective' } },
      }]);
      const inbox = await new PgNotificationRepository(pool).list(id('parisien'), 10);
      const nationalPush = emitted.find(([token]) => token === 'sans_gps')![1];
      expect(await push.target(id('sans_gps'), nationalPush)).toEqual({ category: 'quests' });
      expect(inbox.map(({ type }) => type).sort()).toEqual(
        // Le premier objectif commun atteint, national, débloque aussi le premier cadre de
        // défi collectif et la bannière France (#168).
        ['achievement', 'raid_defeated', 'raid_started', 'raid_started', 'reward_unlocked', 'reward_unlocked'],
      );
      expect(inbox.flatMap((item) => item.type === 'reward_unlocked' ? [item.data] : [])).toEqual(
        expect.arrayContaining([
          { reward: { id: 'frame-objectives-1', name: 'Cadre objectif commun' } },
          { reward: { id: 'banner-france', name: 'Bannière France' } },
        ]),
      );
      expect(inbox.find(({ type }) => type === 'raid_defeated')).toMatchObject({
        read: false, data: { bossName: national, xp: 500 },
      });
      expect(inbox[0]).not.toHaveProperty('actor');
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }, 20_000);

  it('renomme au démarrage les cycles et leurs raids, historique compris, mais pas les événements administrés', async () => {
    const schema = `raid_names_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Pool({ connectionString: url });
    const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema},public` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(await readFile(new URL('../../../../../../database/init.sql', import.meta.url), 'utf8'));
      const cycles = new PgRaidCycles(pool);
      await cycles.installDefaults();

      // Base installée avant #149 : deux cycles et leurs raids portent encore un nom de créature.
      await pool.query(`UPDATE raid_cycle_configs
        SET name = CASE code WHEN 'national' THEN 'Dragon des forêts' ELSE 'Le Roi des Korrigans' END
        WHERE code IN ('national', '53')`);
      const now = new Date();
      await cycles.reconcile(now);
      const { rows: [finished] } = await pool.query<{ id: string }>(`
        INSERT INTO raids (cycle_code, reward_xp, name, max_health, current_health, location, territory,
          status, opens_at, expires_at, finished_at)
        SELECT code, reward_xp, name, max_health, 0, ST_PointOnSurface(territory), territory, 'completed',
          $1::timestamptz - INTERVAL '14 days', $1::timestamptz - INTERVAL '7 days',
          $1::timestamptz - INTERVAL '8 days'
        FROM raid_cycle_configs WHERE code = '53'
        RETURNING id`, [now]);
      const { rows: [event] } = await pool.query<{ id: string }>(`
        INSERT INTO raids (name, max_health, current_health, location, radius_meters, opens_at, expires_at)
        VALUES ('Dragon des forêts', 1000, 1000, ST_SetSRID(ST_MakePoint(2.3522, 48.8566), 4326),
          1000, $1, $2)
        RETURNING id`, [new Date(+now - 60_000), new Date(+now + 3_600_000)]);

      const raids = async () => (await pool.query<{
        id: string; cycle_code: string | null; name: string; state_version: number;
      }>(`SELECT id, cycle_code, name, state_version::integer AS state_version FROM raids ORDER BY id`)).rows;
      const cycleNames = async () => Object.fromEntries((await pool.query<{ code: string; name: string }>(
        'SELECT code, name FROM raid_cycle_configs')).rows.map(({ code, name }) => [code, name]));
      const before = await raids();
      const renamedIds = new Set(before
        .filter(({ cycle_code }) => cycle_code === 'national' || cycle_code === '53')
        .map(({ id }) => id));
      // Le raid national et le raid breton en cours, plus le raid breton terminé.
      expect(renamedIds.size).toBeGreaterThanOrEqual(3);
      expect([...renamedIds]).toContain(finished.id);
      expect(before.find(({ id }) => id === finished.id)?.name).toBe('Le Roi des Korrigans');

      await cycles.installDefaults();

      const names = await cycleNames();
      expect(names).toEqual(Object.fromEntries([
        ...raidRegionGeometries.map(({ code, name }) => [code, name]),
        ['national', 'France'],
      ]));
      expect(names).toMatchObject({ '11': 'Île-de-France', '53': 'Bretagne', '93': "Provence-Alpes-Côte d'Azur" });
      const after = await raids();
      // Un seul changement de version, et seulement pour les raids renommés.
      expect(after).toEqual(before.map((raid) => renamedIds.has(raid.id)
        ? { ...raid, name: raid.cycle_code === 'national' ? 'France' : 'Bretagne', state_version: raid.state_version + 1 }
        : raid));
      expect(after.find(({ id }) => id === finished.id)?.name).toBe('Bretagne');
      expect(after.find(({ id }) => id === event.id)?.name).toBe('Dragon des forêts');

      // Second démarrage : les noms sont déjà à jour, plus rien ne change.
      await cycles.installDefaults();
      expect(await raids()).toEqual(after);
      expect(await cycleNames()).toEqual(names);

      const listed = await new PgLiveRaids(pool).list(randomUUID(), false, false);
      const breton = listed.find(({ regionCode }) => regionCode === '53');
      expect(breton).toMatchObject({ name: 'Bretagne', regionName: 'Bretagne', scope: 'regional' });
      expect(breton).not.toHaveProperty('description');
      expect(listed.find(({ scope }) => scope === 'national')?.name).toBe('France');
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }, 20_000);
});
