import type { Pool } from 'pg';
import type {
  AdminOverviewStats,
  AdminRange,
  AdminRpgStats,
} from '../../../../core/ports/adminRepository.js';
import { rangeToDays, toIsoString } from './shared.js';

// Statistiques du tableau de bord : vue d'ensemble et progression RPG.

export async function getOverviewStats(pool: Pool, range: AdminRange): Promise<AdminOverviewStats> {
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
    teamsRes,
    routesRes,
  ] = await Promise.all([
    pool.query<{
      total_players: string;
      new_players: string;
      password_only: string;
      google_only: string;
      both_auth: string;
      private_accounts: string;
      coach_enabled: string;
      passkey_accounts: string;
    }>(
      `SELECT
         COUNT(*)::bigint AS total_players,
         COUNT(*) FILTER (WHERE created_at >= now() - make_interval(days => $1::int))::bigint AS new_players,
         COUNT(*) FILTER (WHERE password_hash IS NOT NULL AND auth0_sub IS NULL)::bigint AS password_only,
         COUNT(*) FILTER (WHERE password_hash IS NULL AND auth0_sub IS NOT NULL)::bigint AS google_only,
         COUNT(*) FILTER (WHERE password_hash IS NOT NULL AND auth0_sub IS NOT NULL)::bigint AS both_auth,
         COUNT(*) FILTER (WHERE account_visibility = 'private')::bigint AS private_accounts,
         COUNT(*) FILTER (WHERE coach_enabled IS TRUE)::bigint AS coach_enabled,
         (SELECT COUNT(DISTINCT player_id)::bigint FROM player_passkeys) AS passkey_accounts
       FROM players`,
      [days],
    ),
    pool.query<{ dau: string; wau: string; mau: string }>(
      `SELECT
         COUNT(DISTINCT player_id) FILTER (WHERE started_at >= now() - interval '1 day')::bigint AS dau,
         COUNT(DISTINCT player_id) FILTER (WHERE started_at >= now() - interval '7 days')::bigint AS wau,
         COUNT(DISTINCT player_id) FILTER (WHERE started_at >= now() - interval '30 days')::bigint AS mau
       FROM activities`,
    ),
    pool.query<{
      activities_count: string;
      distance_km: string;
      duration_hours: string;
      elevation_meters: string;
      xp_earned: string;
      simulated_activities: string;
    }>(
      `SELECT
         COUNT(*)::bigint AS activities_count,
         COALESCE(ROUND(SUM(distance_meters)::numeric / 1000.0, 2), 0) AS distance_km,
         COALESCE(ROUND(SUM(duration_seconds)::numeric / 3600.0, 2), 0) AS duration_hours,
         COALESCE(SUM(elevation_gain_meters), 0)::bigint AS elevation_meters,
         COALESCE(SUM(xp_earned), 0)::bigint AS xp_earned,
         COUNT(*) FILTER (WHERE is_simulated IS TRUE)::bigint AS simulated_activities
       FROM activities
       WHERE started_at >= now() - make_interval(days => $1::int)`,
      [days],
    ),
    pool.query<{ open_reports: string }>(
      `SELECT COUNT(*)::bigint AS open_reports
         FROM player_reports
        WHERE status = 'open'`,
    ),
    pool.query<{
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
    pool.query<{ sport: string; activities: string; distance_km: string }>(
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
    pool.query<{ source: string; activities: string }>(
      `SELECT
         COALESCE(external_source, 'app') AS source,
         COUNT(*)::bigint AS activities
       FROM activities
       WHERE started_at >= now() - make_interval(days => $1::int)
       GROUP BY 1
       ORDER BY activities DESC, source ASC`,
      [days],
    ),
    pool.query<{
      follows_in_range: string;
      messages_in_range: string;
      blocks_total: string;
      coach_reports_in_range: string;
      group_messages_in_range: string;
    }>(
      `SELECT
         (SELECT COUNT(*)::bigint FROM follows WHERE created_at >= now() - make_interval(days => $1::int)) AS follows_in_range,
         (SELECT COUNT(*)::bigint FROM private_messages WHERE deleted_at IS NULL AND created_at >= now() - make_interval(days => $1::int)) AS messages_in_range,
         (SELECT COUNT(*)::bigint FROM player_blocks) AS blocks_total,
         (SELECT COUNT(*)::bigint FROM coach_weekly_reports WHERE created_at >= now() - make_interval(days => $1::int)) AS coach_reports_in_range,
         (SELECT COUNT(*)::bigint FROM group_chat_messages WHERE type = 'text' AND deleted_at IS NULL AND created_at >= now() - make_interval(days => $1::int)) AS group_messages_in_range`,
      [days],
    ),
    pool.query<{
      active_teams: string;
      team_members: string;
      active_duels: string;
      closed_duels_in_range: string;
    }>(
      `SELECT
         (SELECT COUNT(*)::bigint FROM teams WHERE closed_at IS NULL) AS active_teams,
         (SELECT COUNT(*)::bigint FROM team_members) AS team_members,
         (SELECT COUNT(*)::bigint FROM duels WHERE status = 'active') AS active_duels,
         (SELECT COUNT(*)::bigint FROM duels WHERE status = 'closed' AND finished_at >= now() - make_interval(days => $1::int)) AS closed_duels_in_range`,
      [days],
    ),
    pool.query<{
      community_routes: string;
      published_routes: string;
      imported_routes: string;
      completions_in_range: string;
    }>(
      `SELECT
         (SELECT COUNT(*)::bigint FROM library_routes WHERE publisher_id IS NULL AND import_ref IS NULL AND player_count >= 3) AS community_routes,
         (SELECT COUNT(*)::bigint FROM library_routes WHERE publisher_id IS NOT NULL) AS published_routes,
         (SELECT COUNT(*)::bigint FROM library_routes WHERE import_ref IS NOT NULL) AS imported_routes,
         (SELECT COUNT(*)::bigint FROM library_route_completions WHERE created_at >= now() - make_interval(days => $1::int)) AS completions_in_range`,
      [days],
    ),
  ]);

  const p = playersRes.rows[0];
  const active = activeRes.rows[0];
  const act = activitiesRes.rows[0];
  const social = socialRes.rows[0];
  const teams = teamsRes.rows[0];
  const routes = routesRes.rows[0];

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
      simulatedActivitiesInRange: Number(act?.simulated_activities ?? 0),
    },
    authBreakdown: {
      passwordOnly: Number(p?.password_only ?? 0),
      googleOnly: Number(p?.google_only ?? 0),
      both: Number(p?.both_auth ?? 0),
      privateAccounts: Number(p?.private_accounts ?? 0),
      coachEnabled: Number(p?.coach_enabled ?? 0),
      passkeyAccounts: Number(p?.passkey_accounts ?? 0),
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
      groupMessagesInRange: Number(social?.group_messages_in_range ?? 0),
    },
    teamsAndDuels: {
      activeTeams: Number(teams?.active_teams ?? 0),
      teamMembers: Number(teams?.team_members ?? 0),
      activeDuels: Number(teams?.active_duels ?? 0),
      closedDuelsInRange: Number(teams?.closed_duels_in_range ?? 0),
    },
    routeLibrary: {
      communityRoutes: Number(routes?.community_routes ?? 0),
      publishedRoutes: Number(routes?.published_routes ?? 0),
      importedRoutes: Number(routes?.imported_routes ?? 0),
      completionsInRange: Number(routes?.completions_in_range ?? 0),
    },
  };
}

export async function getRpgStats(pool: Pool): Promise<AdminRpgStats> {
  const [levelsRes, questsRes, raidsRes, achievementsRes] = await Promise.all([
    pool.query<{ bucket: string; players: string }>(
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
    pool.query<{ attempts_7d: string; unique_players_7d: string; completed_7d: string }>(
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
    pool.query<{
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
    pool.query<{ achievement_id: string; claims: string; total_xp: string }>(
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
