import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { PgLiveRaids } from './pgLiveRaids.js';
import { PgPlayerRepository } from './pgPlayerRepo.js';
import { PgRaidCycles } from './pgRaidCycles.js';
import { PgRewardRepository } from './pgRewardRepo.js';
import { PUBLIC_COLUMNS } from './pgSocialRepo.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('récompenses PostGIS', () => {
  it('débloque les cadres d’objectifs communs pour les contributeurs, une fois, et ceux de niveau au palier', async () => {
    const schema = `rewards_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Pool({ connectionString: url });
    const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema},public` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(await readFile(new URL('../../../../../../database/init.sql', import.meta.url), 'utf8'));
      const cycles = new PgRaidCycles(pool);
      await cycles.installDefaults();
      const now = new Date();
      await cycles.reconcile(now);
      const raids = new PgLiveRaids(pool);
      const rewards = new PgRewardRepository(pool);

      // Île-de-France presque atteinte ; le national reste loin de son objectif (non atteint).
      await pool.query(`UPDATE raids SET current_health = 1
        WHERE cycle_code = '11' AND opens_at <= $1 AND expires_at > $1`, [now]);
      // Événement de l'administration, sans points de progression : il compte aussi.
      const { rows: [paris] } = await pool.query<{ id: string }>(`
        INSERT INTO raids (name, max_health, current_health, location, radius_meters, opens_at, expires_at)
        VALUES ('Course de Paris', 1, 1, ST_SetSRID(ST_MakePoint(2.3522, 48.8566), 4326), 1000, $1, $2)
        RETURNING id
      `, [new Date(+now - 60_000), new Date(+now + 3_600_000)]);
      const parisBanner = `banner-event-${paris.id}`;
      const { rows: [alice, bob, carol] } = await pool.query<{ id: string }>(`
        INSERT INTO players (username, email, password_hash) VALUES
          ('alice', 'alice@test.example', 'hash'), ('bob', 'bob@test.example', 'hash'),
          ('carol', 'carol@test.example', 'hash')
        RETURNING id`);

      const batchAt = (latitude: number, longitude: number) => (at: number) => ({
        recordingId: randomUUID(), sequence: 0, sport: 'run' as const,
        samples: [
          { latitude, longitude, accuracyM: 4, period: 0, recordedAt: new Date(at - 20_000).toISOString() },
          { latitude, longitude: longitude + 0.0004, accuracyM: 4, period: 0, recordedAt: new Date(at - 10_000).toISOString() },
        ],
      });
      const parisBatch = batchAt(48.8566, 2.3522);
      const lyonBatch = batchAt(45.764, 4.8357);
      const rewardKeys = async (playerId: string) => (await notified(playerId)).map(({ dedupe_key }) => dedupe_key);
      const notified = async (playerId: string) => (await pool.query<{ dedupe_key: string; payload: unknown }>(
        `SELECT dedupe_key, payload FROM notifications
          WHERE player_id = $1 AND type = 'reward_unlocked' ORDER BY dedupe_key`, [playerId])).rows;

      // La récompense de l'Île-de-France (150 points) fera passer Alice au niveau 5.
      await pool.query('UPDATE players SET experience = 3900, level = 4 WHERE id = $1', [alice.id]);
      const first = parisBatch(+now);
      expect((await raids.confirm(alice.id, first, now))?.contributions).toHaveLength(3);
      // Rejouer le même lot ne crée rien de plus.
      await raids.confirm(alice.id, first, now);

      expect((await rewards.readState(alice.id))?.facts).toEqual({
        level: 5,
        completedObjectives: 2,
        completedNational: 0,
        completedEvents: [{ raidId: paris.id, name: 'Course de Paris', imageUrl: null }],
        completedRegions: ['11'],
      });
      expect((await rewards.readState(carol.id))?.facts).toEqual({
        level: 1, completedObjectives: 0, completedNational: 0, completedEvents: [], completedRegions: [],
      });
      expect(await notified(alice.id)).toEqual([{
        dedupe_key: parisBanner,
        payload: { reward: { id: parisBanner, name: 'Bannière Course de Paris' } },
      }, {
        dedupe_key: 'frame-level-5',
        payload: { reward: { id: 'frame-level-5', name: 'Cadre niveau 5' } },
      }, {
        dedupe_key: 'frame-objectives-1',
        payload: { reward: { id: 'frame-objectives-1', name: 'Cadre objectif commun' } },
      }, {
        dedupe_key: 'palette-region-11',
        payload: { reward: { id: 'palette-region-11', name: 'Palette Île-de-France' } },
      }]);
      expect(await notified(carol.id)).toEqual([]);

      // Contribution tardive à un défi déjà atteint (délai de grâce) : Bob débloque à son tour.
      await raids.confirm(bob.id, parisBatch(+now + 1_000), new Date(+now + 1_000));
      expect((await rewards.readState(bob.id))?.facts.completedObjectives).toBe(2);
      expect(await rewardKeys(bob.id)).toEqual([parisBanner, 'frame-objectives-1', 'palette-region-11']);
      expect(await notified(alice.id)).toHaveLength(4);

      // Nouvelle contribution d'Alice aux mêmes défis : déjà comptés, aucun seuil franchi.
      // Les notifications sont d'abord retirées pour que le dédoublonnage ne masque pas une erreur.
      await pool.query(`DELETE FROM notifications WHERE player_id = $1
        AND dedupe_key IN ('frame-objectives-1', 'palette-region-11')`, [alice.id]);
      await raids.confirm(alice.id, parisBatch(+now + 2_000), new Date(+now + 2_000));
      expect(await rewardKeys(alice.id)).toEqual([parisBanner, 'frame-level-5']);

      // Un autre défi de l'Île-de-France, que ce lot fait atteindre : la région était déjà
      // comptée par le premier, la palette n'est pas notifiée une seconde fois.
      await pool.query(`
        INSERT INTO raids (cycle_code, name, max_health, current_health, location, radius_meters, opens_at, expires_at)
        VALUES ('11', 'Île-de-France', 1, 1, ST_SetSRID(ST_MakePoint(2.3522, 48.8566), 4326), 1000, $1, $2)
      `, [new Date(+now - 30_000), new Date(+now + 3_600_000)]);
      await raids.confirm(alice.id, parisBatch(+now + 2_500), new Date(+now + 2_500));
      expect((await rewards.readState(alice.id))?.facts).toMatchObject({ completedObjectives: 3, completedRegions: ['11'] });
      expect(await rewardKeys(alice.id)).toEqual([parisBanner, 'frame-level-5']);

      // Dave contribue à un événement à Lyon, que le lot d'Erin fait atteindre ensuite :
      // Dave est notifié alors que le lot n'est pas le sien.
      const { rows: [dave, erin] } = await pool.query<{ id: string }>(`
        INSERT INTO players (username, email, password_hash) VALUES
          ('dave', 'dave@test.example', 'hash'), ('erin', 'erin@test.example', 'hash')
        RETURNING id`);
      const { rows: [lyon] } = await pool.query<{ id: string }>(`
        INSERT INTO raids (name, max_health, current_health, location, radius_meters, opens_at, expires_at)
        VALUES ('Événement Lyon', 1000000, 1000000, ST_SetSRID(ST_MakePoint(4.8357, 45.764), 4326), 1000, $1, $2)
        RETURNING id
      `, [new Date(+now - 60_000), new Date(+now + 3_600_000)]);
      await raids.confirm(dave.id, lyonBatch(+now + 3_000), new Date(+now + 3_000));
      expect(await rewardKeys(dave.id)).toEqual([]);
      await pool.query('UPDATE raids SET current_health = 1 WHERE id = $1', [lyon.id]);
      await raids.confirm(erin.id, lyonBatch(+now + 4_000), new Date(+now + 4_000));
      const lyonBanner = `banner-event-${lyon.id}`;
      expect(await rewardKeys(dave.id)).toEqual([lyonBanner, 'frame-objectives-1']);
      expect(await rewardKeys(erin.id)).toEqual([lyonBanner, 'frame-objectives-1']);

      // Le lot de Frank fait atteindre l'objectif national : Alice, qui y avait contribué avec
      // son premier lot, débloque aussi la bannière France.
      const { rows: [frank] } = await pool.query<{ id: string }>(`
        INSERT INTO players (username, email, password_hash) VALUES ('frank', 'frank@test.example', 'hash')
        RETURNING id`);
      await pool.query(`UPDATE raids SET current_health = 1
        WHERE cycle_code = 'national' AND opens_at <= $1 AND expires_at > $1`, [now]);
      await raids.confirm(frank.id, lyonBatch(+now + 5_000), new Date(+now + 5_000));
      // Il passe aussi par l'événement de Lyon, déjà atteint : contribution tardive, comptée.
      expect(await rewardKeys(frank.id)).toEqual([lyonBanner, 'banner-france', 'frame-objectives-1']);
      expect(await rewardKeys(alice.id)).toEqual([parisBanner, 'banner-france', 'frame-level-5']);
      expect((await rewards.readState(alice.id))?.facts.completedNational).toBe(1);

      // Un ancien défi national, antérieur aux cycles, n'a pas de code de cycle : il compte
      // comme national, jamais comme un événement. Placé à Genève, hors du territoire national.
      const { rows: [gina] } = await pool.query<{ id: string }>(`
        INSERT INTO players (username, email, password_hash) VALUES ('gina', 'gina@test.example', 'hash')
        RETURNING id`);
      await pool.query(`
        INSERT INTO raids (id, name, max_health, current_health, location, radius_meters, opens_at, expires_at)
        VALUES ('bbbbbbbc-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'France', 1, 1,
          ST_SetSRID(ST_MakePoint(6.1432, 46.2044), 4326), 1000, $1, $2)
      `, [new Date(+now - 60_000), new Date(+now + 3_600_000)]);
      await raids.confirm(gina.id, batchAt(46.2044, 6.1432)(+now + 6_000), new Date(+now + 6_000));
      expect((await rewards.readState(gina.id))?.facts)
        .toEqual({ level: 1, completedObjectives: 1, completedNational: 1, completedEvents: [], completedRegions: [] });
      expect(await rewardKeys(gina.id)).toEqual(['banner-france', 'frame-objectives-1']);

      // Niveau 5 franchi par un gain d'XP : notifié une fois, pas au gain suivant.
      const players = new PgPlayerRepository(pool);
      await pool.query('UPDATE players SET experience = 3950, level = 4 WHERE id = $1', [carol.id]);
      await players.addExperience(carol.id, 100);
      await players.addExperience(carol.id, 100);
      expect(await rewardKeys(carol.id)).toEqual(['frame-level-5']);

      // Le cadre équipé est lu avec le joueur public.
      await rewards.equip(alice.id, { frame: 'frame-objectives-1', banner: parisBanner });
      expect((await rewards.readState(alice.id))?.equipped).toEqual({ frame: 'frame-objectives-1', banner: parisBanner });
      await rewards.equip(alice.id, { banner: null });
      expect((await rewards.readState(alice.id))?.equipped).toEqual({ frame: 'frame-objectives-1', banner: null });

      // L'image téléversée par l'administration accompagne la bannière de l'événement.
      await pool.query(`UPDATE raids SET boss_image = '\\x00', boss_image_mime = 'image/png',
        boss_image_updated_at = '2026-12-01T00:00:00Z' WHERE id = $1`, [paris.id]);
      expect((await rewards.readState(alice.id))?.facts.completedEvents).toEqual([{
        raidId: paris.id,
        name: 'Course de Paris',
        imageUrl: `/api/raids/${paris.id}/image?v=${Date.parse('2026-12-01T00:00:00Z')}`,
      }]);
      const { rows: [publicAlice] } = await pool.query(`SELECT ${PUBLIC_COLUMNS} FROM players p WHERE p.id = $1`, [alice.id]);
      expect(publicAlice.equipped_frame).toBe('frame-objectives-1');
      expect(await rewards.readState(randomUUID())).toBeNull();
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }, 30_000);
});
