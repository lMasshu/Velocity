import type { Pool } from 'pg';
import { raidCycleAt, type RaidCycleScope } from '../../../core/services/raidCycle.js';
import { regionalRaidBosses } from '../../../core/services/regionalRaidBosses.js';
import { raidRegionGeometries } from './raidRegionGeometries.js';

export const raidGraceMs = 24 * 60 * 60 * 1000;

export class PgRaidCycles {
  constructor(private readonly pool: Pool) {}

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
      SELECT 'national', 'Dragon des forêts', 2500000, 500,
        ST_Multi(ST_Union(territory)) FROM regions
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      WHERE raid_cycle_configs.name LIKE 'Gardien — %'
    `, [JSON.stringify(raidRegionGeometries.map((region) => ({
      ...region, name: regionalRaidBosses[region.code].name,
    })))]);
    await this.pool.query(`
      UPDATE raids r SET name = c.name, state_version = r.state_version + 1
      FROM raid_cycle_configs c
      WHERE r.cycle_code = c.code AND r.name LIKE 'Gardien — %' AND r.name <> c.name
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
    await this.pool.query(`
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
        RETURNING id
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
      )
      SELECT pg_notify('raid_changed', '')
      WHERE EXISTS (SELECT FROM created) OR EXISTS (SELECT FROM expired)
    `, [JSON.stringify(windows), at]);
  }
}
