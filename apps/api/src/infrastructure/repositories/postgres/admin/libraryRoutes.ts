import type { Pool } from 'pg';
import type { ActivityType } from '../../../../core/entities/activity.js';
import type { AccountStatus, AdminLibraryRouteItem } from '../../../../core/ports/adminRepository.js';
import { restrictedAccountSql } from '../accountRestriction.js';
import { isUuid } from '../pgErrors.js';
import { toIsoString } from './shared.js';

// Parcours publiés par les joueurs (#203) : liste et retrait par l'administration. Le nom est
// choisi par l'auteur et montré à tous : c'est ici qu'un nom déplacé est retiré.

export async function listPublishedRoutes(pool: Pool, limit: number): Promise<AdminLibraryRouteItem[]> {
  const { rows } = await pool.query<{
    id: string;
    name: string;
    activity_type: ActivityType;
    distance_meters: number;
    published_at: Date;
    shown: boolean;
    publisher_id: string;
    username: string;
    account_status: AccountStatus;
    restricted: boolean;
  }>(
    `SELECT r.id, r.name, r.activity_type, r.distance_meters, r.published_at,
            r.public_start IS NOT NULL AS shown,
            p.id AS publisher_id, p.username, p.account_status,
            ${restrictedAccountSql('p')} AS restricted
       FROM library_routes r
       JOIN players p ON p.id = r.publisher_id
      WHERE r.publisher_id IS NOT NULL
      ORDER BY r.published_at DESC, r.id
      LIMIT $1`,
    [limit],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    activityType: row.activity_type,
    distanceMeters: row.distance_meters,
    publishedAt: toIsoString(row.published_at),
    shown: row.shown,
    publisher: {
      id: row.publisher_id,
      username: row.username,
      accountStatus: row.account_status,
      restricted: row.restricted,
    },
  }));
}

/** Retrait et ligne du journal dans la même transaction : pas de retrait sans trace. */
export async function removePublishedRoute(pool: Pool, routeId: string, adminId: string): Promise<boolean> {
  if (!isUuid(routeId) || !isUuid(adminId)) return false;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ name: string; publisher_id: string }>(
      `DELETE FROM library_routes
        WHERE id = $1 AND publisher_id IS NOT NULL
        RETURNING name, publisher_id`,
      [routeId],
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
       VALUES ($1, 'route.removed', 'route', $2, $3::jsonb)`,
      [adminId, routeId, JSON.stringify({ name: rows[0].name, publisherId: rows[0].publisher_id })],
    );
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
