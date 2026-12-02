import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { PgAchievementRepository } from './pgAchievementRepo.js';
import { PgPlayerRepository } from './pgPlayerRepo.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('récompenses de trophées PostgreSQL', () => {
  it('compte seulement les données éligibles et crédite une seule fois après concurrence', async () => {
    const pool = new pg.Pool({ connectionString: url });
    const players = new PgPlayerRepository(pool);
    const playerId = randomUUID();
    try {
      await pool.query("INSERT INTO players (id, username, email, password_hash) VALUES ($1, $2, $3, 'test')", [
        playerId, `trophy_${playerId.slice(0, 8)}`, `${playerId}@integration.test`,
      ]);
      await pool.query(`
        INSERT INTO activities (player_id, activity_type, started_at, distance_meters, duration_seconds)
        VALUES ($1, 'run', now(), 4999, 1800), ($1, 'bike', now(), 5000, 900),
          ($1, 'swim', now(), 1200, 2400), ($1, 'run', now(), 42000, 0)`, [playerId]);
      await pool.query(`
        INSERT INTO daily_quests (player_id, quest_day, attempt, attempt_history)
        VALUES ($1, current_date, '{"status":"abandoned","difficulty":"hard"}',
          '{"previous":{"status":"completed","difficulty":"hard"}}'),
          ($1, current_date - 1, '{"status":"completed","difficulty":"easy"}', '{}'),
          ($1, current_date - 2, '{"status":"completed","difficulty":"hard"}', '{}')`, [playerId]);
      const repo = new PgAchievementRepository(pool);
      expect(await repo.readFacts(playerId)).toMatchObject({
        activityCount: 3, longestRunMeters: 4999, hasAppliedRaidDamage: false,
        questsCompleted: 3, questsByDifficulty: { easy: 1, hard: 2 }, questStreak: 3,
        distinctSports: 3, sportsInMonth: 3, consecutiveWeeks: 1,
        sports: {
          run: { longest: 4999, distance: 4999 },
          bike: { longest: 5000 },
          swim: { longest: 1200, distance: 1200, duration: 2400, days: 1 },
        },
      });
      await pool.query(`
        INSERT INTO activities (player_id, activity_type, started_at, distance_meters, duration_seconds, elevation_gain_meters)
        VALUES ($1, 'bike', '2026-03-02T12:00Z', 28000, 3600, 0),
               ($1, 'bike', '2026-03-09T12:00Z', 28001, 3600, 0),
               ($1, 'trail', '2026-03-16T12:00Z', 15000, 3600, 400),
               ($1, 'trail', '2026-03-23T12:00Z', 15000, 3600, 401),
               ($1, 'walk', '2026-03-23T13:00Z', 3000, 1800, 0),
               ($1, 'hike', '2026-03-23T14:00Z', 8000, 7200, 600)`, [playerId]);
      expect(await repo.readFacts(playerId)).toMatchObject({
        consecutiveWeeks: 4, sportsInMonth: 4,
        sports: {
          bike: { fastRides15k: 2, fastRides20k: 2, fastRides: 1 },
          trail: { elevation: 801, highestClimb: 401, trailClimbs8k: 2, trailClimbs12k: 2, trailClimbs: 1 },
          walk: { days: 1, walks3k: 1 },
          hike: { highestClimb: 600 },
        },
      });
      await players.addExperience(playerId, 950);
      const receipts = await Promise.all([
        repo.claim(playerId, 'first-activity', 50),
        repo.claim(playerId, 'first-activity', 50),
        repo.claim(playerId, 'first-quest', 100),
      ]);
      expect(receipts.slice(0, 2).filter(({ newlyClaimed }) => newlyClaimed)).toHaveLength(1);
      expect(await repo.claim(playerId, 'first-activity', 50)).toEqual({
        ...receipts[0], newlyClaimed: false,
      });
      expect(await players.findById(playerId)).toMatchObject({ experience: 1100, level: 2 });
      await pool.query(`
        INSERT INTO activities (player_id, activity_type, started_at, ended_at, distance_meters, duration_seconds)
        VALUES ($1, 'run', '2026-01-03T04:30Z', '2026-01-03T05:00Z', 5000, 1800),
               ($1, 'run', '2026-07-03T04:30Z', '2026-07-03T05:00Z', 5000, 1800),
               ($1, 'walk', '2026-07-03T15:40Z', '2026-07-03T16:00Z', 1500, 1200),
               ($1, 'walk', '2026-07-03T19:20Z', '2026-07-03T20:00Z', 3000, 2400),
               ($1, 'walk', '2026-07-03T16:30Z', '2026-07-03T17:00Z', 1000, 1199)`, [playerId]);
      expect(await repo.readFacts(playerId)).toMatchObject({
        sports: { run: { earlyRuns: 1 }, walk: { eveningWalks: 1 } },
      });
      await expect(repo.claim(playerId, 'rollback', 2147483647)).rejects.toThrow();
      expect((await repo.listClaims(playerId)).has('rollback')).toBe(false);
    } finally {
      await pool.query('DELETE FROM players WHERE id = $1', [playerId]);
      await pool.end();
    }
  });
});
