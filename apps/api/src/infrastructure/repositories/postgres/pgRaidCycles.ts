import type { Pool, PoolClient } from 'pg';
import { raidCycleAt, type RaidCycleScope } from '../../../core/services/raidCycle.js';
import { raidRegionGeometries } from './raidRegionGeometries.js';

export const raidGraceMs = 24 * 60 * 60 * 1000;

export class PgRaidCycles {
  constructor(private readonly pool: Pool) {}

  /**
   * Installe les cycles et resynchronise leurs noms à chaque démarrage : nom officiel de la
   * région, « France » pour le cycle national. Seul le code nomme un cycle (le tableau de bord
   * ne le peut pas). Chaque raid de cycle, historique compris, reprend le nom de son cycle ; seul
   * un raid renommé change de version, pour que les clients relisent son état. Un événement
   * administré (`cycle_code` NULL) garde le nom saisi.
   */
  async installDefaults(): Promise<void> {
    await this.pool.query(`
      WITH regions AS (
        SELECT code, name, ST_Multi(ST_CollectionExtract(ST_MakeValid(
          ST_SetSRID(ST_GeomFromGeoJSON(geometry), 4326)
        ), 3)) AS territory
        FROM jsonb_to_recordset($1::jsonb) AS region(code text, name text, geometry jsonb)
      )
      INSERT INTO raid_cycle_configs (code, name, max_health, reward_xp, territory)
      SELECT code, name, 250000, 150, territory FROM regions
      UNION ALL
      SELECT 'national', 'France', 2500000, 500,
        ST_Multi(ST_Union(territory)) FROM regions
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      WHERE raid_cycle_configs.name <> EXCLUDED.name
    `, [JSON.stringify(raidRegionGeometries)]);
    await this.pool.query(`
      UPDATE raids r SET name = c.name, state_version = r.state_version + 1
      FROM raid_cycle_configs c
      WHERE r.cycle_code = c.code AND r.name <> c.name
    `);
  }

  async reconcile(at = new Date()): Promise<void> {
    const windows = (['regional', 'national'] as const).flatMap((scope: RaidCycleScope) => {
      const current = raidCycleAt(at, scope);
      const previous = raidCycleAt(new Date(current.opensAt.getTime() - 1), scope);
      return (at.getTime() - current.opensAt.getTime() < raidGraceMs
        ? [previous, current] : [current])
        .map(({ opensAt, closesAt }) => ({ national: scope === 'national', opensAt, closesAt }));
    });
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [{ opened }] } = await client.query<{ opened: string[] }>(`
        WITH created AS (
          INSERT INTO raids (cycle_code, reward_xp, name, max_health, current_health,
            location, territory, opens_at, expires_at,
            boss_image, boss_image_mime, boss_image_updated_at)
          SELECT c.code, c.reward_xp, c.name, c.max_health, c.max_health,
            ST_PointOnSurface(c.territory), c.territory, w."opensAt", w."closesAt",
            c.boss_image, c.boss_image_mime,
            CASE WHEN c.boss_image IS NOT NULL THEN now() END
          FROM raid_cycle_configs c
          JOIN jsonb_to_recordset($1::jsonb)
            AS w(national boolean, "opensAt" timestamptz, "closesAt" timestamptz)
            ON w.national = (c.code = 'national')
          WHERE NOT EXISTS (
            SELECT FROM raids r WHERE r.cycle_code = c.code AND r.opens_at = w."opensAt"
          )
          ON CONFLICT (cycle_code, opens_at) DO NOTHING
          RETURNING id, expires_at
        ), closing AS (
          SELECT id FROM raids r WHERE r.status = 'active' AND (
            (r.cycle_code IS NOT NULL AND r.expires_at <= $2::timestamptz - INTERVAL '24 hours'
              AND NOT EXISTS (
                SELECT FROM raid_jobs j
                WHERE j.receipt IS NULL AND j.failed_attempts < 8
                  AND j.received_at >= r.opens_at AND j.received_at < r.expires_at + INTERVAL '24 hours'
              ))
            OR (r.cycle_code IS NULL AND r.territory IS NOT NULL
              AND r.id IN ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'bbbbbbbc-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
              AND EXISTS (SELECT FROM raid_cycle_configs WHERE code = 'national'))
          )
          ORDER BY id FOR UPDATE
        ), expired AS (
          UPDATE raids SET status = 'expired', finished_at = LEAST(expires_at, $2::timestamptz),
            state_version = state_version + 1
          WHERE id IN (SELECT id FROM closing)
          RETURNING id
        ), changed AS (
          SELECT pg_notify('raid_changed', '')
          WHERE EXISTS (SELECT FROM created) OR EXISTS (SELECT FROM expired)
        )
        -- Un raid recréé après sa fin (rattrapage d'un lot en retard) n'est pas annoncé.
        SELECT ARRAY(SELECT id FROM created WHERE expires_at > now()) AS opened,
          (SELECT count(*) FROM changed) AS changed
      `, [JSON.stringify(windows), at]);
      if (opened.length > 0) await announceRaids(client, opened);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

/**
 * Prévient les joueurs concernés par les défis collectifs qui commencent : tous pour le défi
 * national, ceux dont la dernière sortie GPS est partie de la région pour un défi régional.
 * Requête à part, lancée seulement à l'ouverture d'un cycle : jointe à la vérification
 * périodique, elle la rendait assez coûteuse pour déclencher la compilation JIT à chaque passage.
 */
async function announceRaids(client: PoolClient, raidIds: string[]): Promise<void> {
  await client.query(`
    WITH announced AS (
      INSERT INTO notifications (player_id, type, dedupe_key, payload)
      SELECT p.id, 'raid_started', r.id::text, jsonb_build_object(
        'raidId', r.id, 'bossName', r.name, 'national', r.cycle_code = 'national')
      FROM raids r
      JOIN players p ON p.account_status <> 'banned' AND (r.cycle_code = 'national' OR ST_Covers(
        r.territory,
        (SELECT ST_StartPoint(a.track) FROM activities a
         WHERE a.player_id = p.id AND a.track IS NOT NULL
         ORDER BY a.started_at DESC LIMIT 1)))
      WHERE r.id = ANY($1::uuid[])
      ON CONFLICT DO NOTHING
      RETURNING player_id, dedupe_key, created_at
    )
    SELECT enqueue_android_push(a.player_id, 'raids', a.dedupe_key,
      LEAST(a.created_at + interval '1 hour', r.expires_at))
    FROM announced a JOIN raids r ON r.id = a.dedupe_key::uuid
    JOIN push_preferences p ON p.player_id = a.player_id AND p.category = 'raids'
  `, [raidIds]);
}
