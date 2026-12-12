import { performance } from 'node:perf_hooks';
import type { Pool } from 'pg';
import type { AdminHealthStats } from '../../../../core/ports/adminRepository.js';
import { toIsoString } from './shared.js';

// Santé technique : latence de la base, file des défis collectifs, Strava,
// rejets d'activités et file push Android (FCM).

export async function getHealthStats(pool: Pool): Promise<AdminHealthStats> {
  const start = performance.now();
  await pool.query('SELECT 1');
  const latencyMs = Math.round((performance.now() - start) * 10) / 10;

  const [
    raidCountsRes,
    raidErrorsRes,
    stravaConnRes,
    stravaExportsRes,
    rejectionCountsRes,
    recentRejectionsRes,
    pushRes,
  ] = await Promise.all([
    pool.query<{ pending: string; failed: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE receipt IS NULL)::bigint AS pending,
         COUNT(*) FILTER (WHERE failed_attempts > 0)::bigint AS failed
       FROM raid_jobs`,
    ),
    pool.query<{
      id: string;
      failed_attempts: number;
      last_error: string;
      received_at: Date;
    }>(
      `SELECT id, failed_attempts, last_error, received_at
         FROM raid_jobs
        WHERE last_error IS NOT NULL
        ORDER BY received_at DESC
        LIMIT 10`,
    ),
    pool.query<{ connected: string }>(
      `SELECT COUNT(*)::bigint AS connected FROM strava_connections`,
    ),
    pool.query<{ state: string; count: string }>(
      `SELECT state, COUNT(*)::bigint AS count
         FROM strava_exports
        GROUP BY state`,
    ),
    pool.query<{ last_24h: string; last_7d: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE created_at >= now() - interval '24 hours')::bigint AS last_24h,
         COUNT(*) FILTER (WHERE created_at >= now() - interval '7 days')::bigint AS last_7d
       FROM activity_rejections`,
    ),
    pool.query<{
      id: string;
      player_id: string;
      username: string;
      activity_type: string;
      distance_meters: number;
      duration_seconds: number;
      speed_kmh: string | null;
      reason: string;
      created_at: Date;
    }>(
      `SELECT
         ar.id,
         ar.player_id,
         p.username,
         ar.activity_type,
         ar.distance_meters,
         ar.duration_seconds,
         ar.speed_kmh,
         ar.reason,
         ar.created_at
       FROM activity_rejections ar
       JOIN players p ON p.id = ar.player_id
       ORDER BY ar.created_at DESC
       LIMIT 15`,
    ),
    pool.query<{
      active_installations: string;
      pending_deliveries: string;
      retried_deliveries: string;
    }>(
      `SELECT
         (SELECT COUNT(*)::bigint FROM push_installations WHERE token IS NOT NULL) AS active_installations,
         (SELECT COUNT(*)::bigint FROM push_deliveries WHERE NOT finished) AS pending_deliveries,
         (SELECT COUNT(*)::bigint FROM push_deliveries WHERE NOT finished AND attempts > 0) AS retried_deliveries`,
    ),
  ]);

  const exportsByState: Record<string, number> = {};
  for (const row of stravaExportsRes.rows) {
    exportsByState[row.state] = Number(row.count);
  }

  const push = pushRes.rows[0];

  return {
    checkedAt: new Date().toISOString(),
    database: { ok: true, latencyMs },
    raidJobs: {
      pending: Number(raidCountsRes.rows[0]?.pending ?? 0),
      failed: Number(raidCountsRes.rows[0]?.failed ?? 0),
      lastErrors: raidErrorsRes.rows.map((row) => ({
        id: row.id,
        failedAttempts: Number(row.failed_attempts),
        lastError: row.last_error,
        receivedAt: toIsoString(row.received_at),
      })),
    },
    strava: {
      connectedPlayers: Number(stravaConnRes.rows[0]?.connected ?? 0),
      exportsByState,
    },
    activityRejections: {
      last24h: Number(rejectionCountsRes.rows[0]?.last_24h ?? 0),
      last7d: Number(rejectionCountsRes.rows[0]?.last_7d ?? 0),
      recent: recentRejectionsRes.rows.map((row) => ({
        id: row.id,
        playerId: row.player_id,
        username: row.username,
        activityType: row.activity_type,
        distanceMeters: Number(row.distance_meters),
        durationSeconds: Number(row.duration_seconds),
        speedKmh: row.speed_kmh === null ? null : Number(row.speed_kmh),
        reason: row.reason,
        createdAt: toIsoString(row.created_at),
      })),
    },
    androidPush: {
      activeInstallations: Number(push?.active_installations ?? 0),
      pendingDeliveries: Number(push?.pending_deliveries ?? 0),
      retriedDeliveries: Number(push?.retried_deliveries ?? 0),
    },
  };
}
