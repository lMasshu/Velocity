import type { Pool } from 'pg';
import type {
  AdminRaidItem,
  AdminRaidStatus,
  CreateAdminRaidInput,
  UpdateAdminRaidInput,
} from '../../../../core/ports/adminRepository.js';
import { isUuid } from '../pgErrors.js';
import { raidBossImagePath, type RaidBossImage } from '../../../../core/services/raidBossImage.js';
import { toIsoString } from './shared.js';

// Défis collectifs : cycles de boss, liste, création et modification.

export function mapRaidRow(row: {
  id: string;
  name: string;
  status: AdminRaidStatus;
  max_health: string;
  current_health: string;
  latitude: number;
  longitude: number;
  radius_meters: number;
  has_territory: boolean;
  elevation_multiplier: string;
  run_weight: string;
  bike_weight: string;
  swim_weight: string;
  opens_at: Date;
  expires_at: Date | null;
  finished_at: Date | null;
  participants: string;
  total_damage: string;
  boss_image_updated_at: Date | null;
  created_at: Date;
}): AdminRaidItem {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    maxHealth: Number(row.max_health),
    currentHealth: Number(row.current_health),
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    radiusMeters: Number(row.radius_meters),
    hasTerritory: Boolean(row.has_territory),
    elevationMultiplier: Number(row.elevation_multiplier),
    runWeight: Number(row.run_weight),
    bikeWeight: Number(row.bike_weight),
    swimWeight: Number(row.swim_weight),
    opensAt: toIsoString(row.opens_at),
    expiresAt: row.expires_at ? toIsoString(row.expires_at) : null,
    finishedAt: row.finished_at ? toIsoString(row.finished_at) : null,
    participants: Number(row.participants),
    totalDamage: Number(row.total_damage),
    imageUrl: raidBossImagePath(row.id, row.boss_image_updated_at),
    createdAt: toIsoString(row.created_at),
  };
}

export async function listRaidCycles(pool: Pool) {
  const { rows } = await pool.query<{ code: string; name: string; maxHealth: number; rewardXp: number }>(
    `SELECT code, name, max_health::float8 AS "maxHealth", reward_xp AS "rewardXp"
     FROM raid_cycle_configs ORDER BY (code = 'national') DESC, name`,
  );
  return rows;
}

export async function updateRaidCycle(
  pool: Pool,
  code: string,
  maxHealth: number,
  rewardXp: number,
  image?: RaidBossImage,
) {
  const { rowCount } = await pool.query(
    `UPDATE raid_cycle_configs SET max_health = $2, reward_xp = $3,
       boss_image = COALESCE($4, boss_image), boss_image_mime = COALESCE($5, boss_image_mime)
     WHERE code = $1`,
    [code, maxHealth, rewardXp, image?.bytes ?? null, image?.mime ?? null],
  );
  return rowCount === 1;
}

export async function listRaids(pool: Pool, limit: number): Promise<AdminRaidItem[]> {
  const { rows } = await pool.query<{
    id: string;
    name: string;
    status: AdminRaidStatus;
    max_health: string;
    current_health: string;
    latitude: number;
    longitude: number;
    radius_meters: number;
    has_territory: boolean;
    elevation_multiplier: string;
    run_weight: string;
    bike_weight: string;
    swim_weight: string;
    opens_at: Date;
    expires_at: Date | null;
    finished_at: Date | null;
    participants: string;
    total_damage: string;
    boss_image_updated_at: Date | null;
    created_at: Date;
  }>(
    `SELECT
       r.id,
       r.name,
       CASE WHEN r.status = 'active' AND r.expires_at IS NOT NULL AND r.expires_at <= now() THEN 'expired' ELSE r.status END AS status,
       r.max_health,
       r.current_health,
       ST_Y(r.location) AS latitude,
       ST_X(r.location) AS longitude,
       r.radius_meters,
       (r.territory IS NOT NULL) AS has_territory,
       r.elevation_multiplier,
       r.run_weight,
       r.bike_weight,
       r.swim_weight,
       r.opens_at,
       r.expires_at,
       r.finished_at,
       COUNT(DISTINCT rc.player_id)::bigint AS participants,
       COALESCE(SUM(rc.applied_damage), 0)::bigint AS total_damage,
       r.boss_image_updated_at,
       r.created_at
     FROM raids r
     LEFT JOIN raid_contributions rc ON rc.raid_id = r.id
     WHERE r.cycle_code IS NULL
     GROUP BY r.id
     ORDER BY (r.status = 'active' AND (r.expires_at IS NULL OR r.expires_at > now())) DESC, r.created_at DESC
     LIMIT $1`,
    [limit],
  );
  return rows.map((row) => mapRaidRow(row));
}

export async function createRaid(
  pool: Pool,
  input: CreateAdminRaidInput,
  adminId: string,
): Promise<AdminRaidItem> {
  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    const inserted = await client.query<{
      id: string;
      name: string;
      status: AdminRaidStatus;
      max_health: string;
      current_health: string;
      latitude: number;
      longitude: number;
      radius_meters: number;
      has_territory: boolean;
      elevation_multiplier: string;
      run_weight: string;
      bike_weight: string;
      swim_weight: string;
      opens_at: Date;
      expires_at: Date | null;
      finished_at: Date | null;
      participants: string;
      total_damage: string;
      boss_image_updated_at: Date | null;
      created_at: Date;
    }>(
      `INSERT INTO raids (
         name, max_health, current_health, location, radius_meters,
         elevation_multiplier, run_weight, bike_weight, swim_weight,
         status, opens_at, expires_at,
         boss_image, boss_image_mime, boss_image_updated_at
       )
       VALUES (
         $1, $2, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326), $5,
         $6, $7, $8, $9,
         'active', COALESCE($10::timestamptz, now()), $11::timestamptz,
         $12, $13, CASE WHEN $12::bytea IS NOT NULL THEN now() ELSE NULL END
       )
       RETURNING
         id, name, status, max_health, current_health,
         ST_Y(location) AS latitude, ST_X(location) AS longitude,
         radius_meters, (territory IS NOT NULL) AS has_territory,
         elevation_multiplier, run_weight, bike_weight, swim_weight,
         opens_at, expires_at, finished_at,
         0::bigint AS participants, 0::bigint AS total_damage, boss_image_updated_at, created_at`,
      [
        input.name,
        input.maxHealth,
        input.longitude,
        input.latitude,
        input.radiusMeters,
        input.elevationMultiplier,
        input.runWeight,
        input.bikeWeight,
        input.swimWeight,
        input.opensAt ?? null,
        input.expiresAt ?? null,
        input.bossImage?.bytes ?? null,
        input.bossImage?.mime ?? null,
      ],
    );
    const raid = mapRaidRow(inserted.rows[0]);
    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
       VALUES ($1, 'raid.created', 'raid', $2, $3::jsonb)`,
      [
        adminId,
        raid.id,
        JSON.stringify({
          name: raid.name,
          maxHealth: raid.maxHealth,
          radiusMeters: raid.radiusMeters,
          latitude: raid.latitude,
          longitude: raid.longitude,
        }),
      ],
    );
    await client.query("SELECT pg_notify('raid_changed', '')");
    await client.query('COMMIT');
    return raid;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}

export async function updateRaid(
  pool: Pool,
  raidId: string,
  input: UpdateAdminRaidInput,
  adminId: string,
): Promise<AdminRaidItem | null> {
  if (!isUuid(raidId) || !isUuid(adminId)) return null;

  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    const existingRes = await client.query<{
      id: string;
      name: string;
      status: AdminRaidStatus;
      max_health: string;
      current_health: string;
      latitude: number;
      longitude: number;
      radius_meters: number;
      elevation_multiplier: string;
      run_weight: string;
      bike_weight: string;
      swim_weight: string;
      opens_at: Date;
      expires_at: Date | null;
      finished_at: Date | null;
    }>(
      `SELECT
         id, name, status, max_health, current_health,
         ST_Y(location) AS latitude, ST_X(location) AS longitude,
         radius_meters, elevation_multiplier, run_weight, bike_weight, swim_weight,
          opens_at, expires_at, finished_at
        FROM raids
        WHERE id = $1 AND cycle_code IS NULL
        FOR UPDATE`,
      [raidId],
    );
    if (existingRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const cur = existingRes.rows[0];

    const nextName = input.name ?? cur.name;
    const nextMaxHealth = input.maxHealth ?? Number(cur.max_health);
    const nextStatus: AdminRaidStatus = input.status ?? cur.status;
    let nextCurrentHealth =
      input.currentHealth !== undefined
        ? Math.min(input.currentHealth, nextMaxHealth)
        : Math.min(Number(cur.current_health), nextMaxHealth);
    let nextFinishedAt: Date | string | null = cur.finished_at;

    if (input.status === 'completed') {
      nextCurrentHealth = 0;
      nextFinishedAt = new Date().toISOString();
    } else if (input.status === 'expired') {
      nextFinishedAt = new Date().toISOString();
    } else if (input.status === 'active') {
      nextFinishedAt = null;
      if (nextCurrentHealth === 0) {
        nextCurrentHealth = nextMaxHealth;
      }
    }

    const nextLat = input.latitude ?? Number(cur.latitude);
    const nextLon = input.longitude ?? Number(cur.longitude);
    const nextRadius = input.radiusMeters ?? Number(cur.radius_meters);
    const nextElevation = input.elevationMultiplier ?? Number(cur.elevation_multiplier);
    const nextRun = input.runWeight ?? Number(cur.run_weight);
    const nextBike = input.bikeWeight ?? Number(cur.bike_weight);
    const nextSwim = input.swimWeight ?? Number(cur.swim_weight);
    const nextOpensAt = input.opensAt ?? cur.opens_at;
    const nextExpiresAt = input.expiresAt !== undefined ? input.expiresAt : cur.expires_at;

    const updatedRes = await client.query<{
      id: string;
      name: string;
      status: AdminRaidStatus;
      max_health: string;
      current_health: string;
      latitude: number;
      longitude: number;
      radius_meters: number;
      has_territory: boolean;
      elevation_multiplier: string;
      run_weight: string;
      bike_weight: string;
      swim_weight: string;
      opens_at: Date;
      expires_at: Date | null;
      finished_at: Date | null;
      participants: string;
      total_damage: string;
      boss_image_updated_at: Date | null;
      created_at: Date;
    }>(
      `UPDATE raids
          SET name = $2,
              max_health = $3,
              current_health = $4,
              location = ST_SetSRID(ST_MakePoint($5, $6), 4326),
              radius_meters = $7,
              elevation_multiplier = $8,
              run_weight = $9,
              bike_weight = $10,
              swim_weight = $11,
              status = $12,
              opens_at = $13::timestamptz,
              expires_at = $14::timestamptz,
              finished_at = $15::timestamptz,
              state_version = state_version + 1
        WHERE id = $1
        RETURNING
          id, name, status, max_health, current_health,
          ST_Y(location) AS latitude, ST_X(location) AS longitude,
          radius_meters, (territory IS NOT NULL) AS has_territory,
          elevation_multiplier, run_weight, bike_weight, swim_weight,
          opens_at, expires_at, finished_at,
          (SELECT COUNT(DISTINCT player_id)::bigint FROM raid_contributions WHERE raid_id = raids.id) AS participants,
          (SELECT COALESCE(SUM(applied_damage), 0)::bigint FROM raid_contributions WHERE raid_id = raids.id) AS total_damage,
          boss_image_updated_at,
          created_at`,
      [
        raidId,
        nextName,
        nextMaxHealth,
        nextCurrentHealth,
        nextLon,
        nextLat,
        nextRadius,
        nextElevation,
        nextRun,
        nextBike,
        nextSwim,
        nextStatus,
        nextOpensAt,
        nextExpiresAt,
        nextFinishedAt,
      ],
    );

    const raid = mapRaidRow(updatedRes.rows[0]);
    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
       VALUES ($1, 'raid.updated', 'raid', $2, $3::jsonb)`,
      [
        adminId,
        raid.id,
        JSON.stringify({
          previousStatus: cur.status,
          newStatus: raid.status,
          name: raid.name,
          maxHealth: raid.maxHealth,
          currentHealth: raid.currentHealth,
        }),
      ],
    );
    await client.query("SELECT pg_notify('raid_changed', '')");
    await client.query('COMMIT');
    return raid;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}
