import type { Pool } from 'pg';
import type { AchievementRepository } from '../../../core/ports/achievementRepository.js';
import type { AchievementFacts, ClaimReceipt } from '../../../core/services/achievements.js';
import { XP_TIME_ZONE } from '../../../core/services/xpRules.js';
import { PgPlayerRepository } from './pgPlayerRepo.js';

const receiptColumns = 'achievement_id AS "achievementId", claimed_at AS "claimedAt", xp_awarded AS "xpAwarded"';

export class PgAchievementRepository implements AchievementRepository {
  constructor(private readonly pool: Pool) {}

  async readFeaturedIds(playerId: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ featured_achievement_ids: string[] }>(
      'SELECT featured_achievement_ids FROM players WHERE id = $1', [playerId],
    );
    return rows[0]?.featured_achievement_ids ?? [];
  }

  async saveFeaturedIds(playerId: string, ids: string[]): Promise<void> {
    await this.pool.query('UPDATE players SET featured_achievement_ids = $2 WHERE id = $1', [playerId, ids]);
  }

  async readFacts(playerId: string): Promise<AchievementFacts> {
    const { rows } = await this.pool.query<AchievementFacts>(`
      WITH eligible AS MATERIALIZED (
        SELECT activity_type, distance_meters, elevation_gain_meters, duration_seconds,
          started_at AT TIME ZONE 'UTC' AS started_utc,
          (ended_at AT TIME ZONE $2)::time AS finish_time
        FROM activities WHERE player_id = $1 AND duration_seconds > 0
      ), disciplines AS (
        SELECT * FROM eligible WHERE activity_type IN ('run', 'walk', 'bike', 'trail', 'mtb', 'hike', 'swim', 'cross-country-ski')
      ), sport_stats AS (
        SELECT activity_type, jsonb_build_object(
          'longest', max(distance_meters), 'distance', sum(distance_meters),
          'elevation', sum(elevation_gain_meters), 'highestClimb', max(elevation_gain_meters),
          'duration', max(duration_seconds), 'days', count(DISTINCT started_utc::date),
          'walks3k', count(*) FILTER (WHERE distance_meters >= 3000),
          'fastRides15k', count(*) FILTER (WHERE distance_meters >= 15000 AND distance_meters::bigint * 36 > duration_seconds::bigint * 220),
          'fastRides20k', count(*) FILTER (WHERE distance_meters >= 20000 AND distance_meters::bigint * 36 > duration_seconds::bigint * 250),
          'fastRides', count(*) FILTER (WHERE distance_meters >= 25000 AND distance_meters::bigint * 36 > duration_seconds::bigint * 280),
          'trailClimbs8k', count(*) FILTER (WHERE distance_meters >= 8000 AND elevation_gain_meters > 150),
          'trailClimbs12k', count(*) FILTER (WHERE distance_meters >= 12000 AND elevation_gain_meters > 250),
          'trailClimbs', count(*) FILTER (WHERE distance_meters >= 15000 AND elevation_gain_meters > 400),
          'mtbClimbs15k', count(*) FILTER (WHERE distance_meters >= 15000 AND elevation_gain_meters > 150),
          'mtbClimbs20k', count(*) FILTER (WHERE distance_meters >= 20000 AND elevation_gain_meters > 250),
          'mtbClimbs', count(*) FILTER (WHERE distance_meters >= 25000 AND elevation_gain_meters > 350),
          'earlyRuns', count(*) FILTER (WHERE activity_type = 'run' AND finish_time < time '07:00'),
          'eveningWalks', count(*) FILTER (WHERE activity_type = 'walk'
            AND duration_seconds BETWEEN 1200 AND 2400
            AND finish_time >= time '18:00' AND finish_time < time '22:00')
        ) AS stats FROM disciplines GROUP BY activity_type
      ), active_weeks AS (
        SELECT DISTINCT date_trunc('week', started_utc)::date AS week FROM eligible
      ), streaks AS (
        SELECT week - 7 * row_number() OVER (ORDER BY week)::int AS streak FROM active_weeks
      ), quest_stats AS (
        SELECT difficulty, count(*)::int AS total FROM (
          SELECT attempt->>'difficulty' AS difficulty
          FROM daily_quests WHERE player_id = $1 AND attempt->>'status' = 'completed'
          UNION ALL
          SELECT history.value->>'difficulty'
          FROM daily_quests q, jsonb_each(q.attempt_history) AS history
          WHERE q.player_id = $1 AND history.value->>'status' = 'completed'
        ) completed GROUP BY difficulty
      ), quest_days AS (
        SELECT quest_day FROM daily_quests q WHERE q.player_id = $1 AND (
          q.attempt->>'status' = 'completed' OR EXISTS (
            SELECT 1 FROM jsonb_each(q.attempt_history) AS history WHERE history.value->>'status' = 'completed'
          )
        )
      ), quest_streaks AS (
        SELECT quest_day - row_number() OVER (ORDER BY quest_day)::int AS streak FROM quest_days
      )
      SELECT count(*)::int AS "activityCount",
        COALESCE(max(distance_meters) FILTER (WHERE activity_type = 'run'), 0) AS "longestRunMeters",
        COALESCE((SELECT jsonb_object_agg(activity_type, stats) FROM sport_stats), '{}'::jsonb) AS sports,
        (SELECT count(*)::int FROM sport_stats) AS "distinctSports",
        COALESCE((SELECT count(DISTINCT activity_type)::int FROM disciplines
          GROUP BY date_trunc('month', started_utc) ORDER BY count(DISTINCT activity_type) DESC LIMIT 1), 0) AS "sportsInMonth",
        COALESCE((SELECT count(*)::int FROM streaks GROUP BY streak ORDER BY count(*) DESC LIMIT 1), 0) AS "consecutiveWeeks",
        COALESCE((SELECT sum(total)::int FROM quest_stats), 0) AS "questsCompleted",
        COALESCE((SELECT jsonb_object_agg(difficulty, total) FROM quest_stats
          WHERE difficulty IS NOT NULL), '{}'::jsonb) AS "questsByDifficulty",
        COALESCE((SELECT count(*)::int FROM quest_streaks GROUP BY streak
          ORDER BY count(*) DESC LIMIT 1), 0) AS "questStreak",
        EXISTS (
          SELECT 1 FROM raid_contributions WHERE player_id = $1 AND applied_damage > 0
        ) AS "hasAppliedRaidDamage"
      FROM eligible`, [playerId, XP_TIME_ZONE]);
    return rows[0]!;
  }

  async listClaims(playerId: string): Promise<Map<string, ClaimReceipt>> {
    const { rows } = await this.pool.query<ClaimReceipt>(
      `SELECT ${receiptColumns} FROM player_achievement_claims WHERE player_id = $1`, [playerId],
    );
    return new Map(rows.map((receipt) => [receipt.achievementId, receipt]));
  }

  async claim(playerId: string, id: string, xp: number) {
    const client = await this.pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      const { rows: [inserted] } = await client.query<ClaimReceipt>(`
        INSERT INTO player_achievement_claims (player_id, achievement_id, xp_awarded)
        VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING ${receiptColumns}`, [playerId, id, xp]);
      if (inserted) await new PgPlayerRepository(client).addExperience(playerId, xp);
      const receipt = inserted ?? (await client.query<ClaimReceipt>(`
        SELECT ${receiptColumns} FROM player_achievement_claims WHERE player_id = $1 AND achievement_id = $2`,
      [playerId, id])).rows[0]!;
      await client.query('COMMIT');
      return { ...receipt, newlyClaimed: Boolean(inserted) };
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
      throw error;
    } finally {
      client.release(discard);
    }
  }
}
