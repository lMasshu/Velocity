import type { Pool } from 'pg';
import { ACTIVITY_TYPES, MAX_SPEED_KMH } from '../../../../core/entities/activity.js';
import type {
  NewActivityRejection,
  SuspectCandidates,
} from '../../../../core/ports/adminRepository.js';
import {
  BLOCKS_ALERT_THRESHOLD,
  GREY_ZONE_MIN_DISTANCE_METERS,
  GREY_ZONE_MIN_DURATION_SECONDS,
  REJECTIONS_7D_MEDIUM_THRESHOLD,
  XP_24H_SPIKE_THRESHOLD,
  greyZoneThresholdKmh,
} from '../../../../core/services/adminSuspectRules.js';
import { isUuid } from '../pgErrors.js';
import { toIsoString } from './shared.js';

// Activités suspectes : rejets anti-triche et candidats à examiner.

export async function recordActivityRejection(
  pool: Pool,
  rejection: NewActivityRejection,
): Promise<void> {
  if (!isUuid(rejection.playerId)) return;
  await pool.query(
    `INSERT INTO activity_rejections
       (player_id, activity_type, distance_meters, duration_seconds, speed_kmh, reason)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      rejection.playerId,
      rejection.activityType,
      Math.max(0, Math.round(rejection.distanceMeters)),
      Math.max(0, Math.round(rejection.durationSeconds)),
      rejection.speedKmh,
      rejection.reason.slice(0, 1000),
    ],
  );
}

export async function listSuspectCandidates(pool: Pool): Promise<SuspectCandidates> {
  const sports = [...ACTIVITY_TYPES];
  const greyThresholds = sports.map((sport) => greyZoneThresholdKmh(sport));
  const hardLimits = sports.map((sport) => MAX_SPEED_KMH[sport]);

  const [speedRes, rejectionRes, xpRes, flaggedRes] = await Promise.all([
    pool.query<{
      activity_id: string;
      player_id: string;
      username: string;
      level: number;
      account_status: string;
      activity_type: string;
      distance_meters: number;
      duration_seconds: number;
      speed_kmh: string;
      started_at: Date;
      external_source: string | null;
    }>(
      `WITH thresholds AS (
         SELECT sport, min_speed_kmh, max_speed_kmh
         FROM unnest($1::text[], $2::numeric[], $3::numeric[]) AS t(sport, min_speed_kmh, max_speed_kmh)
       )
       SELECT
         a.id AS activity_id,
         a.player_id,
         p.username,
         p.level,
         p.account_status,
         a.activity_type,
         a.distance_meters,
         a.duration_seconds,
         ROUND((a.distance_meters::numeric / a.duration_seconds) * 3.6, 1) AS speed_kmh,
         a.started_at,
         a.external_source
       FROM activities a
       JOIN players p ON p.id = a.player_id
       JOIN thresholds t ON t.sport = a.activity_type
       WHERE a.started_at >= now() - interval '30 days'
         AND a.duration_seconds > 0
         AND (
           (
             a.duration_seconds >= $4
             AND a.distance_meters >= $5
             AND (a.distance_meters::numeric / a.duration_seconds) * 3.6 >= t.min_speed_kmh
           )
           OR (a.distance_meters::numeric / a.duration_seconds) * 3.6 > t.max_speed_kmh
         )
       ORDER BY a.started_at DESC
       LIMIT 100`,
      [sports, greyThresholds, hardLimits, GREY_ZONE_MIN_DURATION_SECONDS, GREY_ZONE_MIN_DISTANCE_METERS],
    ),
    pool.query<{
      player_id: string;
      username: string;
      level: number;
      account_status: string;
      rejections_last_7d: string;
      last_reason: string;
    }>(
      `WITH bursts AS (
         SELECT
           player_id,
           COUNT(*)::int AS rejections_last_7d,
           (ARRAY_AGG(reason ORDER BY created_at DESC))[1] AS last_reason
         FROM activity_rejections
         WHERE created_at >= now() - interval '7 days'
         GROUP BY player_id
         HAVING COUNT(*) >= $1
       )
       SELECT
         p.id AS player_id,
         p.username,
         p.level,
         p.account_status,
         b.rejections_last_7d,
         b.last_reason
       FROM bursts b
       JOIN players p ON p.id = b.player_id
       ORDER BY b.rejections_last_7d DESC
       LIMIT 50`,
      [REJECTIONS_7D_MEDIUM_THRESHOLD],
    ),
    pool.query<{
      player_id: string;
      username: string;
      level: number;
      account_status: string;
      xp_last_24h: string;
    }>(
      `WITH xp_24h AS (
         SELECT player_id, SUM(xp)::bigint AS total_xp
         FROM (
           SELECT player_id, xp_earned AS xp
           FROM activities
           WHERE created_at >= now() - interval '24 hours'
           UNION ALL
           SELECT player_id, xp_awarded AS xp
           FROM player_achievement_claims
           WHERE claimed_at >= now() - interval '24 hours'
         ) src
         GROUP BY player_id
         HAVING SUM(xp) >= $1
       )
       SELECT
         p.id AS player_id,
         p.username,
         p.level,
         p.account_status,
         x.total_xp AS xp_last_24h
       FROM xp_24h x
       JOIN players p ON p.id = x.player_id
       ORDER BY x.total_xp DESC
       LIMIT 50`,
      [XP_24H_SPIKE_THRESHOLD],
    ),
    pool.query<{
      player_id: string;
      username: string;
      level: number;
      account_status: string;
      cheating_reports: string;
      blocks_received: string;
    }>(
      `WITH cheating AS (
         SELECT reported_id AS player_id, COUNT(*)::int AS cheating_reports
         FROM player_reports
         WHERE status = 'open' AND reason = 'cheating'
         GROUP BY reported_id
       ),
       blocks AS (
         SELECT blocked_id AS player_id, COUNT(*)::int AS blocks_received
         FROM player_blocks
         GROUP BY blocked_id
       )
       SELECT
         p.id AS player_id,
         p.username,
         p.level,
         p.account_status,
         COALESCE(c.cheating_reports, 0)::int AS cheating_reports,
         COALESCE(b.blocks_received, 0)::int AS blocks_received
       FROM players p
       LEFT JOIN cheating c ON c.player_id = p.id
       LEFT JOIN blocks b ON b.player_id = p.id
       WHERE COALESCE(c.cheating_reports, 0) > 0
          OR COALESCE(b.blocks_received, 0) >= $1
       ORDER BY COALESCE(c.cheating_reports, 0) DESC, COALESCE(b.blocks_received, 0) DESC
       LIMIT 50`,
      [BLOCKS_ALERT_THRESHOLD],
    ),
  ]);

  return {
    speedAnomalies: speedRes.rows.map((row) => ({
      activityId: row.activity_id,
      playerId: row.player_id,
      username: row.username,
      level: Number(row.level),
      accountStatus: row.account_status,
      activityType: row.activity_type,
      distanceMeters: Number(row.distance_meters),
      durationSeconds: Number(row.duration_seconds),
      speedKmh: Number(row.speed_kmh),
      startedAt: toIsoString(row.started_at),
      externalSource: row.external_source,
    })),
    rejectionBursts: rejectionRes.rows.map((row) => ({
      playerId: row.player_id,
      username: row.username,
      level: Number(row.level),
      accountStatus: row.account_status,
      rejectionsLast7d: Number(row.rejections_last_7d),
      lastReason: row.last_reason,
    })),
    xpSpikes: xpRes.rows.map((row) => ({
      playerId: row.player_id,
      username: row.username,
      level: Number(row.level),
      accountStatus: row.account_status,
      xpLast24h: Number(row.xp_last_24h),
    })),
    flaggedAccounts: flaggedRes.rows.map((row) => ({
      playerId: row.player_id,
      username: row.username,
      level: Number(row.level),
      accountStatus: row.account_status,
      cheatingReports: Number(row.cheating_reports),
      blocksReceived: Number(row.blocks_received),
    })),
  };
}
