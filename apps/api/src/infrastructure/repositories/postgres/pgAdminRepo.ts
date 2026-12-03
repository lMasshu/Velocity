import { performance } from 'node:perf_hooks';
import type { Pool } from 'pg';
import { ACTIVITY_TYPES, MAX_SPEED_KMH } from '../../../core/entities/activity.js';
import type {
  AccountModerationInput,
  AccountModerationResult,
  AccountStatus,
  AdminAccountItem,
  AdminAuditLogItem,
  AdminHealthStats,
  AdminOverviewStats,
  AdminRaidItem,
  AdminRaidStatus,
  AdminRange,
  AdminReportItem,
  AdminRepository,
  AdminRpgStats,
  CreateAdminRaidInput,
  NewActivityRejection,
  ReportReason,
  ReportStatus,
  SuspectCandidates,
  UpdateAdminRaidInput,
} from '../../../core/ports/adminRepository.js';
import {
  BLOCKS_ALERT_THRESHOLD,
  GREY_ZONE_MIN_DISTANCE_METERS,
  GREY_ZONE_MIN_DURATION_SECONDS,
  REJECTIONS_7D_MEDIUM_THRESHOLD,
  XP_24H_SPIKE_THRESHOLD,
  greyZoneThresholdKmh,
} from '../../../core/services/adminSuspectRules.js';
import { isUuid } from './pgErrors.js';
import type { AvatarMime } from '../../../core/ports/avatarRepository.js';
import {
  raidBossImagePath,
  type RaidBossImage,
  type StoredRaidBossImage,
} from '../../../core/services/raidBossImage.js';

function rangeToDays(range: AdminRange): number {
  switch (range) {
    case '7d':
      return 7;
    case '30d':
      return 30;
    case '90d':
      return 90;
  }
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, '\\$&');
}

export class PgAdminRepository implements AdminRepository {
  constructor(private readonly pool: Pool) {}

  async isAdmin(playerId: string): Promise<boolean> {
    if (!isUuid(playerId)) return false;
    const { rowCount } = await this.pool.query(
      `SELECT 1
         FROM players
        WHERE id = $1
          AND role = 'admin'
          AND account_status = 'active'`,
      [playerId],
    );
    return (rowCount ?? 0) > 0;
  }

  async recordActivityRejection(rejection: NewActivityRejection): Promise<void> {
    if (!isUuid(rejection.playerId)) return;
    await this.pool.query(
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

  async getOverviewStats(range: AdminRange): Promise<AdminOverviewStats> {
    const days = rangeToDays(range);

    const [
      playersRes,
      activeRes,
      activitiesRes,
      reportsRes,
      dailyRes,
      sportsRes,
      sourcesRes,
      socialRes,
    ] = await Promise.all([
      this.pool.query<{
        total_players: string;
        new_players: string;
        password_only: string;
        google_only: string;
        both_auth: string;
        private_accounts: string;
        coach_enabled: string;
      }>(
        `SELECT
           COUNT(*)::bigint AS total_players,
           COUNT(*) FILTER (WHERE created_at >= now() - make_interval(days => $1::int))::bigint AS new_players,
           COUNT(*) FILTER (WHERE password_hash IS NOT NULL AND auth0_sub IS NULL)::bigint AS password_only,
           COUNT(*) FILTER (WHERE password_hash IS NULL AND auth0_sub IS NOT NULL)::bigint AS google_only,
           COUNT(*) FILTER (WHERE password_hash IS NOT NULL AND auth0_sub IS NOT NULL)::bigint AS both_auth,
           COUNT(*) FILTER (WHERE account_visibility = 'private')::bigint AS private_accounts,
           COUNT(*) FILTER (WHERE coach_enabled IS TRUE)::bigint AS coach_enabled
         FROM players`,
        [days],
      ),
      this.pool.query<{ dau: string; wau: string; mau: string }>(
        `SELECT
           COUNT(DISTINCT player_id) FILTER (WHERE started_at >= now() - interval '1 day')::bigint AS dau,
           COUNT(DISTINCT player_id) FILTER (WHERE started_at >= now() - interval '7 days')::bigint AS wau,
           COUNT(DISTINCT player_id) FILTER (WHERE started_at >= now() - interval '30 days')::bigint AS mau
         FROM activities`,
      ),
      this.pool.query<{
        activities_count: string;
        distance_km: string;
        duration_hours: string;
        elevation_meters: string;
        xp_earned: string;
      }>(
        `SELECT
           COUNT(*)::bigint AS activities_count,
           COALESCE(ROUND(SUM(distance_meters)::numeric / 1000.0, 2), 0) AS distance_km,
           COALESCE(ROUND(SUM(duration_seconds)::numeric / 3600.0, 2), 0) AS duration_hours,
           COALESCE(SUM(elevation_gain_meters), 0)::bigint AS elevation_meters,
           COALESCE(SUM(xp_earned), 0)::bigint AS xp_earned
         FROM activities
         WHERE started_at >= now() - make_interval(days => $1::int)`,
        [days],
      ),
      this.pool.query<{ open_reports: string }>(
        `SELECT COUNT(*)::bigint AS open_reports
           FROM player_reports
          WHERE status = 'open'`,
      ),
      this.pool.query<{
        day: string;
        new_players: string;
        activities: string;
        distance_km: string;
        xp_earned: string;
      }>(
        `WITH bounds AS (
           SELECT ((now() AT TIME ZONE 'UTC')::date - ($1::int - 1)) AS start_day,
                  (now() AT TIME ZONE 'UTC')::date AS end_day
         ),
         days AS (
           SELECT generate_series(b.start_day, b.end_day, interval '1 day')::date AS day
           FROM bounds b
         ),
         reg AS (
           SELECT (created_at AT TIME ZONE 'UTC')::date AS day, COUNT(*)::int AS new_players
           FROM players, bounds b
           WHERE (created_at AT TIME ZONE 'UTC')::date >= b.start_day
           GROUP BY 1
         ),
         act AS (
           SELECT
             (started_at AT TIME ZONE 'UTC')::date AS day,
             COUNT(*)::int AS activities,
             COALESCE(ROUND(SUM(distance_meters)::numeric / 1000.0, 2), 0) AS distance_km,
             COALESCE(SUM(xp_earned), 0)::bigint AS xp_earned
           FROM activities, bounds b
           WHERE (started_at AT TIME ZONE 'UTC')::date >= b.start_day
           GROUP BY 1
         )
         SELECT
           to_char(d.day, 'YYYY-MM-DD') AS day,
           COALESCE(r.new_players, 0)::int AS new_players,
           COALESCE(a.activities, 0)::int AS activities,
           COALESCE(a.distance_km, 0) AS distance_km,
           COALESCE(a.xp_earned, 0)::bigint AS xp_earned
         FROM days d
         LEFT JOIN reg r ON r.day = d.day
         LEFT JOIN act a ON a.day = d.day
         ORDER BY d.day ASC`,
        [days],
      ),
      this.pool.query<{ sport: string; activities: string; distance_km: string }>(
        `SELECT
           activity_type AS sport,
           COUNT(*)::bigint AS activities,
           COALESCE(ROUND(SUM(distance_meters)::numeric / 1000.0, 2), 0) AS distance_km
         FROM activities
         WHERE started_at >= now() - make_interval(days => $1::int)
         GROUP BY activity_type
         ORDER BY activities DESC, sport ASC`,
        [days],
      ),
      this.pool.query<{ source: string; activities: string }>(
        `SELECT
           COALESCE(external_source, 'app') AS source,
           COUNT(*)::bigint AS activities
         FROM activities
         WHERE started_at >= now() - make_interval(days => $1::int)
         GROUP BY 1
         ORDER BY activities DESC, source ASC`,
        [days],
      ),
      this.pool.query<{
        follows_in_range: string;
        messages_in_range: string;
        blocks_total: string;
        coach_reports_in_range: string;
      }>(
        `SELECT
           (SELECT COUNT(*)::bigint FROM follows WHERE created_at >= now() - make_interval(days => $1::int)) AS follows_in_range,
           (SELECT COUNT(*)::bigint FROM private_messages WHERE created_at >= now() - make_interval(days => $1::int)) AS messages_in_range,
           (SELECT COUNT(*)::bigint FROM player_blocks) AS blocks_total,
           (SELECT COUNT(*)::bigint FROM coach_weekly_reports WHERE created_at >= now() - make_interval(days => $1::int)) AS coach_reports_in_range`,
        [days],
      ),
    ]);

    const p = playersRes.rows[0];
    const active = activeRes.rows[0];
    const act = activitiesRes.rows[0];
    const social = socialRes.rows[0];

    return {
      range,
      kpis: {
        totalPlayers: Number(p?.total_players ?? 0),
        newPlayersInRange: Number(p?.new_players ?? 0),
        dau: Number(active?.dau ?? 0),
        wau: Number(active?.wau ?? 0),
        mau: Number(active?.mau ?? 0),
        activitiesInRange: Number(act?.activities_count ?? 0),
        distanceKmInRange: Number(act?.distance_km ?? 0),
        durationHoursInRange: Number(act?.duration_hours ?? 0),
        elevationMetersInRange: Number(act?.elevation_meters ?? 0),
        xpEarnedInRange: Number(act?.xp_earned ?? 0),
        openReports: Number(reportsRes.rows[0]?.open_reports ?? 0),
      },
      authBreakdown: {
        passwordOnly: Number(p?.password_only ?? 0),
        googleOnly: Number(p?.google_only ?? 0),
        both: Number(p?.both_auth ?? 0),
        privateAccounts: Number(p?.private_accounts ?? 0),
        coachEnabled: Number(p?.coach_enabled ?? 0),
      },
      dailySeries: dailyRes.rows.map((row) => ({
        day: row.day,
        newPlayers: Number(row.new_players),
        activities: Number(row.activities),
        distanceKm: Number(row.distance_km),
        xpEarned: Number(row.xp_earned),
      })),
      sportsBreakdown: sportsRes.rows.map((row) => ({
        sport: row.sport,
        activities: Number(row.activities),
        distanceKm: Number(row.distance_km),
      })),
      sourcesBreakdown: sourcesRes.rows.map((row) => ({
        source: row.source,
        activities: Number(row.activities),
      })),
      social: {
        followsInRange: Number(social?.follows_in_range ?? 0),
        messagesInRange: Number(social?.messages_in_range ?? 0),
        blocksTotal: Number(social?.blocks_total ?? 0),
        coachReportsInRange: Number(social?.coach_reports_in_range ?? 0),
      },
    };
  }

  async getRpgStats(): Promise<AdminRpgStats> {
    const [levelsRes, questsRes, raidsRes, achievementsRes] = await Promise.all([
      this.pool.query<{ bucket: string; players: string }>(
        `WITH buckets(ord, bucket, min_lvl, max_lvl) AS (
           VALUES
             (1, 'Niv. 1', 1, 1),
             (2, 'Niv. 2–4', 2, 4),
             (3, 'Niv. 5–9', 5, 9),
             (4, 'Niv. 10–19', 10, 19),
             (5, 'Niv. 20+', 20, 2147483647)
         )
         SELECT b.bucket, COUNT(p.id)::bigint AS players
         FROM buckets b
         LEFT JOIN players p ON p.level BETWEEN b.min_lvl AND b.max_lvl
         GROUP BY b.ord, b.bucket
         ORDER BY b.ord ASC`,
      ),
      this.pool.query<{ attempts_7d: string; unique_players_7d: string; completed_7d: string }>(
        `SELECT
           COUNT(*)::bigint AS attempts_7d,
           COUNT(DISTINCT player_id)::bigint AS unique_players_7d,
           COUNT(*) FILTER (
             WHERE attempt->>'status' = 'completed'
                OR EXISTS (
                  SELECT 1
                  FROM jsonb_each(attempt_history) AS hist(k, v)
                  WHERE jsonb_typeof(hist.v) = 'object' AND hist.v->>'status' = 'completed'
                )
           )::bigint AS completed_7d
         FROM daily_quests
         WHERE quest_day >= ((now() AT TIME ZONE 'UTC')::date - 6)`,
      ),
      this.pool.query<{
        id: string;
        name: string;
        status: string;
        current_health: string;
        max_health: string;
        expires_at: Date | null;
        participants: string;
        total_damage: string;
      }>(
        `SELECT
           r.id,
           r.name,
           r.status,
           r.current_health,
           r.max_health,
           r.expires_at,
           COUNT(DISTINCT rc.player_id)::bigint AS participants,
           COALESCE(SUM(rc.applied_damage), 0)::bigint AS total_damage
         FROM raids r
         LEFT JOIN raid_contributions rc ON rc.raid_id = r.id
         GROUP BY r.id
         ORDER BY (r.status = 'active') DESC, r.created_at DESC
         LIMIT 10`,
      ),
      this.pool.query<{ achievement_id: string; claims: string; total_xp: string }>(
        `SELECT
           achievement_id,
           COUNT(*)::bigint AS claims,
           COALESCE(SUM(xp_awarded), 0)::bigint AS total_xp
         FROM player_achievement_claims
         GROUP BY achievement_id
         ORDER BY claims DESC, total_xp DESC, achievement_id ASC
         LIMIT 10`,
      ),
    ]);

    const q = questsRes.rows[0];
    return {
      levelDistribution: levelsRes.rows.map((row) => ({
        bucket: row.bucket,
        players: Number(row.players),
      })),
      dailyQuests: {
        attempts7d: Number(q?.attempts_7d ?? 0),
        uniquePlayers7d: Number(q?.unique_players_7d ?? 0),
        completed7d: Number(q?.completed_7d ?? 0),
      },
      raids: raidsRes.rows.map((row) => ({
        id: row.id,
        name: row.name,
        status: row.status,
        currentHealth: Number(row.current_health),
        maxHealth: Number(row.max_health),
        participants: Number(row.participants),
        totalDamage: Number(row.total_damage),
        expiresAt: row.expires_at ? toIsoString(row.expires_at) : null,
      })),
      topAchievements: achievementsRes.rows.map((row) => ({
        achievementId: row.achievement_id,
        claims: Number(row.claims),
        totalXp: Number(row.total_xp),
      })),
    };
  }

  async getHealthStats(): Promise<AdminHealthStats> {
    const start = performance.now();
    await this.pool.query('SELECT 1');
    const latencyMs = Math.round((performance.now() - start) * 10) / 10;

    const [
      raidCountsRes,
      raidErrorsRes,
      stravaConnRes,
      stravaExportsRes,
      rejectionCountsRes,
      recentRejectionsRes,
    ] = await Promise.all([
      this.pool.query<{ pending: string; failed: string }>(
        `SELECT
           COUNT(*) FILTER (WHERE receipt IS NULL)::bigint AS pending,
           COUNT(*) FILTER (WHERE failed_attempts > 0)::bigint AS failed
         FROM raid_jobs`,
      ),
      this.pool.query<{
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
      this.pool.query<{ connected: string }>(
        `SELECT COUNT(*)::bigint AS connected FROM strava_connections`,
      ),
      this.pool.query<{ state: string; count: string }>(
        `SELECT state, COUNT(*)::bigint AS count
           FROM strava_exports
          GROUP BY state`,
      ),
      this.pool.query<{ last_24h: string; last_7d: string }>(
        `SELECT
           COUNT(*) FILTER (WHERE created_at >= now() - interval '24 hours')::bigint AS last_24h,
           COUNT(*) FILTER (WHERE created_at >= now() - interval '7 days')::bigint AS last_7d
         FROM activity_rejections`,
      ),
      this.pool.query<{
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
    ]);

    const exportsByState: Record<string, number> = {};
    for (const row of stravaExportsRes.rows) {
      exportsByState[row.state] = Number(row.count);
    }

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
    };
  }

  async listReports(filters: {
    status?: ReportStatus;
    reason?: ReportReason;
    limit: number;
  }): Promise<AdminReportItem[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.status) {
      params.push(filters.status);
      conditions.push(`r.status = $${params.length}`);
    }
    if (filters.reason) {
      params.push(filters.reason);
      conditions.push(`r.reason = $${params.length}`);
    }
    params.push(filters.limit);
    const limitParam = `$${params.length}`;
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const { rows } = await this.pool.query<{
      id: string;
      reason: ReportReason;
      message: string | null;
      status: ReportStatus;
      created_at: Date;
      reporter_id: string;
      reporter_username: string;
      reported_id: string;
      reported_username: string;
      reported_level: number;
      reported_status: AccountStatus;
      open_reports_count: string;
      blocks_received_count: string;
    }>(
      `SELECT
         r.id,
         r.reason,
         r.message,
         r.status,
         r.created_at,
         rep.id AS reporter_id,
         rep.username AS reporter_username,
         tgt.id AS reported_id,
         tgt.username AS reported_username,
         tgt.level AS reported_level,
         tgt.account_status AS reported_status,
         (SELECT COUNT(*)::bigint FROM player_reports pr WHERE pr.reported_id = tgt.id AND pr.status = 'open') AS open_reports_count,
         (SELECT COUNT(*)::bigint FROM player_blocks pb WHERE pb.blocked_id = tgt.id) AS blocks_received_count
       FROM player_reports r
       JOIN players rep ON rep.id = r.reporter_id
       JOIN players tgt ON tgt.id = r.reported_id
       ${whereClause}
       ORDER BY (r.status = 'open') DESC, r.created_at DESC
       LIMIT ${limitParam}`,
      params,
    );

    return rows.map((row) => ({
      id: row.id,
      reason: row.reason,
      message: row.message,
      status: row.status,
      createdAt: toIsoString(row.created_at),
      reporter: {
        id: row.reporter_id,
        username: row.reporter_username,
      },
      reported: {
        id: row.reported_id,
        username: row.reported_username,
        level: Number(row.reported_level),
        accountStatus: row.reported_status,
        openReportsCount: Number(row.open_reports_count),
        blocksReceivedCount: Number(row.blocks_received_count),
      },
    }));
  }

  async updateReportStatus(
    reportId: string,
    status: ReportStatus,
    adminId: string,
    note?: string,
  ): Promise<boolean> {
    if (!isUuid(reportId) || !isUuid(adminId)) return false;

    const client = await this.pool.connect();
    let discardClient = false;
    try {
      await client.query('BEGIN');
      const previous = await client.query<{ status: ReportStatus }>(
        `SELECT status FROM player_reports WHERE id = $1 FOR UPDATE`,
        [reportId],
      );
      if (previous.rowCount === 0) {
        await client.query('ROLLBACK');
        return false;
      }
      await client.query(
        `UPDATE player_reports SET status = $2 WHERE id = $1`,
        [reportId, status],
      );
      await client.query(
        `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
         VALUES ($1, 'report.status_updated', 'report', $2, $3::jsonb)`,
        [
          adminId,
          reportId,
          JSON.stringify({
            previousStatus: previous.rows[0].status,
            newStatus: status,
            ...(note ? { note } : {}),
          }),
        ],
      );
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

  async listAccounts(filters: {
    q?: string;
    status?: AccountStatus;
    limit: number;
  }): Promise<AdminAccountItem[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    const search = filters.q?.trim();
    if (search) {
      params.push(`%${escapeLike(search)}%`);
      const p = `$${params.length}`;
      conditions.push(`(p.username ILIKE ${p} ESCAPE '\\' OR p.email::text ILIKE ${p} ESCAPE '\\')`);
    }
    if (filters.status) {
      params.push(filters.status);
      conditions.push(`p.account_status = $${params.length}`);
    }
    params.push(filters.limit);
    const limitParam = `$${params.length}`;
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // Liste blanche stricte : jamais de password_hash, auth0_sub, avatar_image ni credentials Strava.
    const { rows } = await this.pool.query<{
      id: string;
      username: string;
      email: string;
      role: 'player' | 'admin';
      account_status: AccountStatus;
      account_visibility: 'public' | 'private';
      level: number;
      experience: number;
      practiced_sport: string | null;
      activities_count: string;
      open_reports_count: string;
      blocks_received_count: string;
      warnings_count: string;
      suspended_until: Date | null;
      moderation_note: string | null;
      created_at: Date;
    }>(
      `SELECT
         p.id,
         p.username,
         p.email::text AS email,
         p.role,
         p.account_status,
         p.account_visibility,
         p.level,
         p.experience,
         p.practiced_sport,
         (SELECT COUNT(*)::bigint FROM activities a WHERE a.player_id = p.id) AS activities_count,
         (SELECT COUNT(*)::bigint FROM player_reports pr WHERE pr.reported_id = p.id AND pr.status = 'open') AS open_reports_count,
         (SELECT COUNT(*)::bigint FROM player_blocks pb WHERE pb.blocked_id = p.id) AS blocks_received_count,
         (SELECT COUNT(*)::bigint FROM player_warnings pw WHERE pw.player_id = p.id) AS warnings_count,
         p.suspended_until,
         p.moderation_note,
         p.created_at
       FROM players p
       ${whereClause}
       ORDER BY p.created_at DESC
       LIMIT ${limitParam}`,
      params,
    );

    return rows.map((row) => ({
      id: row.id,
      username: row.username,
      email: row.email,
      role: row.role,
      accountStatus: row.account_status,
      accountVisibility: row.account_visibility,
      level: Number(row.level),
      experience: Number(row.experience),
      practicedSport: row.practiced_sport,
      activitiesCount: Number(row.activities_count),
      openReportsCount: Number(row.open_reports_count),
      blocksReceivedCount: Number(row.blocks_received_count),
      warningsCount: Number(row.warnings_count),
      suspendedUntil: row.suspended_until ? toIsoString(row.suspended_until) : null,
      moderationNote: row.moderation_note,
      createdAt: toIsoString(row.created_at),
    }));
  }

  async moderateAccount(
    playerId: string,
    input: AccountModerationInput,
    adminId: string,
  ): Promise<AccountModerationResult> {
    if (!isUuid(playerId) || !isUuid(adminId)) return { outcome: 'not_found' };
    if (playerId.toLowerCase() === adminId.toLowerCase()) return { outcome: 'self_forbidden' };

    const client = await this.pool.connect();
    let discardClient = false;
    try {
      await client.query('BEGIN');
      const targetRes = await client.query<{
        id: string;
        role: 'player' | 'admin';
        account_status: AccountStatus;
      }>(`SELECT id, role, account_status FROM players WHERE id = $1 FOR UPDATE`, [playerId]);

      if (targetRes.rowCount === 0) {
        await client.query('ROLLBACK');
        return { outcome: 'not_found' };
      }
      const target = targetRes.rows[0];
      if (target.role === 'admin' && input.action !== 'reactivate') {
        await client.query('ROLLBACK');
        return { outcome: 'admin_protected' };
      }

      let auditAction: string;
      let auditDetails: Record<string, unknown>;

      if (input.action === 'warn') {
        await client.query(
          `INSERT INTO player_warnings (player_id, admin_id, reason) VALUES ($1, $2, $3)`,
          [playerId, adminId, input.reason],
        );
        await client.query(
          `UPDATE players SET moderation_note = $2 WHERE id = $1`,
          [playerId, input.reason],
        );
        auditAction = 'account.warned';
        auditDetails = { reason: input.reason };
      } else if (input.action === 'suspend') {
        const suspendedUntil = new Date(Date.now() + input.durationHours * 3600_000).toISOString();
        await client.query(
          `UPDATE players
              SET account_status = 'suspended',
                  suspended_until = $2::timestamptz,
                  moderation_note = $3
            WHERE id = $1`,
          [playerId, suspendedUntil, input.reason],
        );
        auditAction = 'account.suspended';
        auditDetails = {
          previousStatus: target.account_status,
          durationHours: input.durationHours,
          suspendedUntil,
          reason: input.reason,
        };
      } else if (input.action === 'ban') {
        await client.query(
          `UPDATE players
              SET account_status = 'banned',
                  suspended_until = NULL,
                  moderation_note = $2
            WHERE id = $1`,
          [playerId, input.reason],
        );
        auditAction = 'account.banned';
        auditDetails = {
          previousStatus: target.account_status,
          reason: input.reason,
        };
      } else {
        await client.query(
          `UPDATE players
              SET account_status = 'active',
                  suspended_until = NULL,
                  moderation_note = $2
            WHERE id = $1`,
          [playerId, input.reason ?? null],
        );
        auditAction = 'account.reactivated';
        auditDetails = {
          previousStatus: target.account_status,
          ...(input.reason ? { reason: input.reason } : {}),
        };
      }

      await client.query(
        `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
         VALUES ($1, $2, 'player', $3, $4::jsonb)`,
        [adminId, auditAction, playerId, JSON.stringify(auditDetails)],
      );

      const refreshed = await client.query<{
        id: string;
        username: string;
        email: string;
        role: 'player' | 'admin';
        account_status: AccountStatus;
        account_visibility: 'public' | 'private';
        level: number;
        experience: number;
        practiced_sport: string | null;
        activities_count: string;
        open_reports_count: string;
        blocks_received_count: string;
        warnings_count: string;
        suspended_until: Date | null;
        moderation_note: string | null;
        created_at: Date;
      }>(
        `SELECT
           p.id,
           p.username,
           p.email::text AS email,
           p.role,
           p.account_status,
           p.account_visibility,
           p.level,
           p.experience,
           p.practiced_sport,
           (SELECT COUNT(*)::bigint FROM activities a WHERE a.player_id = p.id) AS activities_count,
           (SELECT COUNT(*)::bigint FROM player_reports pr WHERE pr.reported_id = p.id AND pr.status = 'open') AS open_reports_count,
           (SELECT COUNT(*)::bigint FROM player_blocks pb WHERE pb.blocked_id = p.id) AS blocks_received_count,
           (SELECT COUNT(*)::bigint FROM player_warnings pw WHERE pw.player_id = p.id) AS warnings_count,
           p.suspended_until,
           p.moderation_note,
           p.created_at
         FROM players p
         WHERE p.id = $1`,
        [playerId],
      );

      await client.query('COMMIT');
      const row = refreshed.rows[0];
      return {
        outcome: 'ok',
        account: {
          id: row.id,
          username: row.username,
          email: row.email,
          role: row.role,
          accountStatus: row.account_status,
          accountVisibility: row.account_visibility,
          level: Number(row.level),
          experience: Number(row.experience),
          practicedSport: row.practiced_sport,
          activitiesCount: Number(row.activities_count),
          openReportsCount: Number(row.open_reports_count),
          blocksReceivedCount: Number(row.blocks_received_count),
          warningsCount: Number(row.warnings_count),
          suspendedUntil: row.suspended_until ? toIsoString(row.suspended_until) : null,
          moderationNote: row.moderation_note,
          createdAt: toIsoString(row.created_at),
        },
      };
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

  async listSuspectCandidates(): Promise<SuspectCandidates> {
    const sports = [...ACTIVITY_TYPES];
    const greyThresholds = sports.map((sport) => greyZoneThresholdKmh(sport));
    const hardLimits = sports.map((sport) => MAX_SPEED_KMH[sport]);

    const [speedRes, rejectionRes, xpRes, flaggedRes] = await Promise.all([
      this.pool.query<{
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
      this.pool.query<{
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
      this.pool.query<{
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
      this.pool.query<{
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

  private mapRaidRow(row: {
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

  async listRaidCycles() {
    const { rows } = await this.pool.query<{ code: string; name: string; maxHealth: number; rewardXp: number }>(
      `SELECT code, name, max_health::float8 AS "maxHealth", reward_xp AS "rewardXp"
       FROM raid_cycle_configs ORDER BY (code = 'national') DESC, name`,
    );
    return rows;
  }

  async updateRaidCycle(code: string, maxHealth: number, rewardXp: number, image?: RaidBossImage) {
    const { rowCount } = await this.pool.query(
      `UPDATE raid_cycle_configs SET max_health = $2, reward_xp = $3,
         boss_image = COALESCE($4, boss_image), boss_image_mime = COALESCE($5, boss_image_mime)
       WHERE code = $1`,
      [code, maxHealth, rewardXp, image?.bytes ?? null, image?.mime ?? null],
    );
    return rowCount === 1;
  }

  async listRaids(limit: number): Promise<AdminRaidItem[]> {
    const { rows } = await this.pool.query<{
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
    return rows.map((row) => this.mapRaidRow(row));
  }

  async createRaid(input: CreateAdminRaidInput, adminId: string): Promise<AdminRaidItem> {
    const client = await this.pool.connect();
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
      const raid = this.mapRaidRow(inserted.rows[0]);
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

  async updateRaid(
    raidId: string,
    input: UpdateAdminRaidInput,
    adminId: string,
  ): Promise<AdminRaidItem | null> {
    if (!isUuid(raidId) || !isUuid(adminId)) return null;

    const client = await this.pool.connect();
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

      const raid = this.mapRaidRow(updatedRes.rows[0]);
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

  async saveRaidBossImage(
    raidId: string,
    image: RaidBossImage,
    adminId: string,
  ): Promise<Date | null> {
    if (!isUuid(raidId) || !isUuid(adminId)) return null;
    const client = await this.pool.connect();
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

  async removeRaidBossImage(raidId: string, adminId: string): Promise<boolean> {
    if (!isUuid(raidId) || !isUuid(adminId)) return false;
    const client = await this.pool.connect();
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

  async findRaidBossImage(raidId: string): Promise<StoredRaidBossImage | null> {
    if (!isUuid(raidId)) return null;
    const { rows } = await this.pool.query<{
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

  async listAuditLogs(limit: number): Promise<AdminAuditLogItem[]> {
    const { rows } = await this.pool.query<{
      id: string;
      admin_id: string;
      admin_username: string;
      action: string;
      target_type: 'player' | 'report' | 'activity' | 'raid';
      target_id: string;
      details: Record<string, unknown>;
      created_at: Date;
    }>(
      `SELECT
         l.id,
         l.admin_id,
         p.username AS admin_username,
         l.action,
         l.target_type,
         l.target_id,
         l.details,
         l.created_at
       FROM admin_audit_logs l
       JOIN players p ON p.id = l.admin_id
       ORDER BY l.created_at DESC
       LIMIT $1`,
      [limit],
    );
    return rows.map((row) => ({
      id: row.id,
      adminId: row.admin_id,
      adminUsername: row.admin_username,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      details: row.details ?? {},
      createdAt: toIsoString(row.created_at),
    }));
  }
}
