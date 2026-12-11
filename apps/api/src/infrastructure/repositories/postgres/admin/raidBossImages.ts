import type { Pool } from 'pg';
import { isUuid } from '../pgErrors.js';
import type { AvatarMime } from '../../../../core/ports/avatarRepository.js';
import type {
  RaidBossImage,
  StoredRaidBossImage,
} from '../../../../core/services/raidBossImage.js';

// Images des boss de défis collectifs.

export async function saveRaidBossImage(
  pool: Pool,
  raidId: string,
  image: RaidBossImage,
  adminId: string,
): Promise<Date | null> {
  if (!isUuid(raidId) || !isUuid(adminId)) return null;
  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ boss_image_updated_at: Date }>(
      `UPDATE raids
          SET boss_image = $2,
              boss_image_mime = $3,
              boss_image_updated_at = now(),
              state_version = state_version + 1
        WHERE id = $1 AND cycle_code IS NULL
        RETURNING boss_image_updated_at`,
      [raidId, image.bytes, image.mime],
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }
    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
       VALUES ($1, 'raid.image_updated', 'raid', $2, $3::jsonb)`,
      [adminId, raidId, JSON.stringify({ mime: image.mime, bytes: image.bytes.length })],
    );
    await client.query("SELECT pg_notify('raid_changed', '')");
    await client.query('COMMIT');
    return rows[0].boss_image_updated_at;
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

export async function removeRaidBossImage(
  pool: Pool,
  raidId: string,
  adminId: string,
): Promise<boolean> {
  if (!isUuid(raidId) || !isUuid(adminId)) return false;
  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    const { rowCount } = await client.query(
      `UPDATE raids
          SET boss_image = NULL,
              boss_image_mime = NULL,
              boss_image_updated_at = NULL,
              state_version = state_version + 1
        WHERE id = $1 AND cycle_code IS NULL`,
       [raidId],
    );
    if (!rowCount) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
       VALUES ($1, 'raid.image_removed', 'raid', $2, '{}'::jsonb)`,
      [adminId, raidId],
    );
    await client.query("SELECT pg_notify('raid_changed', '')");
    await client.query('COMMIT');
    return true;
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

export async function findRaidBossImage(
  pool: Pool,
  raidId: string,
): Promise<StoredRaidBossImage | null> {
  if (!isUuid(raidId)) return null;
  const { rows } = await pool.query<{
    boss_image: Buffer;
    boss_image_mime: AvatarMime;
    boss_image_updated_at: Date;
  }>(
    `SELECT boss_image, boss_image_mime, boss_image_updated_at
       FROM raids
      WHERE id = $1 AND boss_image IS NOT NULL`,
    [raidId],
  );
  const row = rows[0];
  return row
    ? { bytes: row.boss_image, mime: row.boss_image_mime, updatedAt: row.boss_image_updated_at }
    : null;
}
