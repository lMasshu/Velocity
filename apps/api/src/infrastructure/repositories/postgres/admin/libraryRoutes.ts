import type { Pool } from 'pg';
import type { ActivityType } from '../../../../core/entities/activity.js';
import type {
  AccountStatus,
  AdminCommunityRouteItem,
  AdminLibraryRouteDetail,
  AdminLibraryRouteItem,
} from '../../../../core/ports/adminRepository.js';
import { restrictedAccountSql } from '../accountRestriction.js';
import { isUuid } from '../pgErrors.js';
import { toIsoString } from './shared.js';

// Parcours publiés par les joueurs (#203) et parcours communautaires (3+ joueurs) :
// liste, fiche détaillée (tracé public uniquement) et retrait par l'administration.

function parsePublicTrackSegments(rawGeoJson: string | null): Array<Array<[number, number]>> {
  if (!rawGeoJson) return [];
  try {
    const parsed = JSON.parse(rawGeoJson) as { type?: string; coordinates?: unknown };
    if (parsed.type === 'MultiLineString' && Array.isArray(parsed.coordinates)) {
      return parsed.coordinates
        .filter((seg): seg is unknown[] => Array.isArray(seg))
        .map((seg) =>
          seg
            .filter((pt): pt is [number, number] => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
            .map((pt): [number, number] => [Number(pt[0]), Number(pt[1])]),
        )
        .filter((seg) => seg.length >= 2);
    }
    if (parsed.type === 'LineString' && Array.isArray(parsed.coordinates)) {
      const seg = parsed.coordinates
        .filter((pt): pt is [number, number] => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
        .map((pt): [number, number] => [Number(pt[0]), Number(pt[1])]);
      return seg.length >= 2 ? [seg] : [];
    }
  } catch {
    return [];
  }
  return [];
}

export async function listPublishedRoutes(pool: Pool, limit: number): Promise<AdminLibraryRouteItem[]> {
  const { rows } = await pool.query<{
    id: string;
    name: string;
    activity_type: ActivityType;
    distance_meters: number;
    elevation_gain_meters: number;
    median_duration_seconds: number;
    is_loop: boolean;
    player_count: number;
    completion_count: number;
    published_at: Date;
    shown: boolean;
    publisher_id: string;
    username: string;
    account_status: AccountStatus;
    restricted: boolean;
  }>(
    `SELECT r.id, r.name, r.activity_type, r.distance_meters,
            r.elevation_gain_meters, r.median_duration_seconds, r.is_loop,
            r.player_count, r.completion_count, r.published_at,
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
    distanceMeters: Number(row.distance_meters),
    elevationGainMeters: Number(row.elevation_gain_meters),
    medianDurationSeconds: Number(row.median_duration_seconds),
    isLoop: Boolean(row.is_loop),
    playerCount: Number(row.player_count),
    completionCount: Number(row.completion_count),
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

export async function listCommunityRoutes(pool: Pool, limit: number): Promise<AdminCommunityRouteItem[]> {
  const { rows } = await pool.query<{
    id: string;
    name: string | null;
    activity_type: ActivityType;
    distance_meters: number;
    elevation_gain_meters: number;
    median_duration_seconds: number;
    is_loop: boolean;
    player_count: number;
    completion_count: number;
    created_at: Date;
    shown: boolean;
  }>(
    `SELECT r.id, r.name, r.activity_type, r.distance_meters,
            r.elevation_gain_meters, r.median_duration_seconds, r.is_loop,
            r.player_count, r.completion_count, r.created_at,
            r.public_start IS NOT NULL AS shown
       FROM library_routes r
      WHERE r.publisher_id IS NULL
        AND r.import_ref IS NULL
        AND r.player_count >= 3
      ORDER BY r.completion_count DESC, r.created_at DESC, r.id
      LIMIT $1`,
    [limit],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    activityType: row.activity_type,
    distanceMeters: Number(row.distance_meters),
    elevationGainMeters: Number(row.elevation_gain_meters),
    medianDurationSeconds: Number(row.median_duration_seconds),
    isLoop: Boolean(row.is_loop),
    playerCount: Number(row.player_count),
    completionCount: Number(row.completion_count),
    createdAt: toIsoString(row.created_at),
    shown: row.shown,
  }));
}

export async function getLibraryRouteDetail(pool: Pool, routeId: string): Promise<AdminLibraryRouteDetail | null> {
  if (!isUuid(routeId)) return null;
  const { rows } = await pool.query<{
    id: string;
    name: string | null;
    activity_type: ActivityType;
    distance_meters: number;
    elevation_gain_meters: number;
    median_duration_seconds: number;
    is_loop: boolean;
    player_count: number;
    completion_count: number;
    completions_30d: string;
    created_at: Date;
    published_at: Date | null;
    shown: boolean;
    public_mask_meters: number | null;
    publish_mask_meters: number | null;
    public_start_lat: number | null;
    public_start_lng: number | null;
    public_track_geojson: string | null;
    publisher_id: string | null;
    username: string | null;
    account_status: AccountStatus | null;
    restricted: boolean | null;
    publisher_routes_count: string;
  }>(
    `SELECT r.id, r.name, r.activity_type, r.distance_meters,
            r.elevation_gain_meters, r.median_duration_seconds, r.is_loop,
            r.player_count, r.completion_count,
            (SELECT COUNT(*)::bigint
               FROM library_route_completions c
              WHERE c.route_id = r.id
                AND c.created_at >= now() - interval '30 days') AS completions_30d,
            r.created_at, r.published_at,
            r.public_start IS NOT NULL AS shown,
            r.public_mask_meters, r.publish_mask_meters,
            CASE WHEN r.public_start IS NOT NULL THEN ST_Y(r.public_start::geometry) ELSE NULL END AS public_start_lat,
            CASE WHEN r.public_start IS NOT NULL THEN ST_X(r.public_start::geometry) ELSE NULL END AS public_start_lng,
            CASE WHEN r.public_track IS NOT NULL THEN ST_AsGeoJSON(ST_Simplify(r.public_track, 0.00005)) ELSE NULL END AS public_track_geojson,
            p.id AS publisher_id, p.username, p.account_status,
            CASE WHEN p.id IS NOT NULL THEN ${restrictedAccountSql('p')} ELSE NULL END AS restricted,
            CASE WHEN p.id IS NOT NULL THEN (
              SELECT COUNT(*)::bigint FROM library_routes pr WHERE pr.publisher_id = p.id
            ) ELSE 0 END AS publisher_routes_count
       FROM library_routes r
       LEFT JOIN players p ON p.id = r.publisher_id
      WHERE r.id = $1
        AND (r.publisher_id IS NOT NULL OR (r.import_ref IS NULL AND r.player_count >= 3))`,
    [routeId],
  );

  const row = rows[0];
  if (!row) return null;

  const isPublished = row.publisher_id !== null;
  return {
    id: row.id,
    kind: isPublished ? 'published' : 'community',
    name: row.name,
    activityType: row.activity_type,
    distanceMeters: Number(row.distance_meters),
    elevationGainMeters: Number(row.elevation_gain_meters),
    medianDurationSeconds: Number(row.median_duration_seconds),
    isLoop: Boolean(row.is_loop),
    playerCount: Number(row.player_count),
    completionCount: Number(row.completion_count),
    completions30d: Number(row.completions_30d ?? 0),
    createdAt: toIsoString(row.created_at),
    publishedAt: row.published_at ? toIsoString(row.published_at) : null,
    shown: row.shown,
    publicMaskMeters: row.public_mask_meters === null ? null : Number(row.public_mask_meters),
    publishMaskMeters: row.publish_mask_meters === null ? null : Number(row.publish_mask_meters),
    publicStart:
      row.public_start_lat !== null && row.public_start_lng !== null
        ? { lat: Number(row.public_start_lat), lng: Number(row.public_start_lng) }
        : null,
    publicTrackSegments: parsePublicTrackSegments(row.public_track_geojson),
    publisher:
      isPublished && row.publisher_id && row.username && row.account_status
        ? {
            id: row.publisher_id,
            username: row.username,
            accountStatus: row.account_status,
            restricted: Boolean(row.restricted),
            publishedRoutesCount: Number(row.publisher_routes_count ?? 1),
          }
        : null,
  };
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
