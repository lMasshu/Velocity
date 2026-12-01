import type { Pool } from 'pg';
import type { DailyQuest, DailyQuestRepository } from '../../../core/services/dailyQuest.js';

export class PgDailyQuestRepository implements DailyQuestRepository {
  constructor(private readonly pool: Pool) {}

  async get(playerId: string, day: string, id?: string): Promise<DailyQuest | null> {
    const result = await this.pool.query<{ attempt: DailyQuest }>(
      `SELECT CASE WHEN $3::text IS NULL OR attempt->>'id' = $3
                   THEN attempt ELSE attempt_history -> $3 END AS attempt
       FROM daily_quests WHERE player_id = $1 AND quest_day = $2`,
      [playerId, day, id ?? null],
    );
    return result.rows[0]?.attempt ?? null;
  }

  async start(playerId: string, quest: DailyQuest): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO daily_quests (player_id, quest_day, attempt)
       VALUES ($1, $2, $3)
       ON CONFLICT (player_id, quest_day) DO UPDATE SET
         attempt = EXCLUDED.attempt,
         attempt_history = CASE WHEN daily_quests.attempt->>'status' = 'active'
           THEN daily_quests.attempt_history || jsonb_build_object(daily_quests.attempt->>'id', daily_quests.attempt)
           ELSE daily_quests.attempt_history END
       WHERE daily_quests.attempt->>'status' = 'abandoned'
          OR (daily_quests.attempt->>'status' = 'active'
              AND (daily_quests.attempt->>'expiresAt')::bigint <= $4)`,
      [playerId, quest.day, quest, quest.startedAt],
    );
    return result.rowCount === 1;
  }

  async findSwimAttempt(playerId: string, day: string, startedAt: number, endedAt: number): Promise<DailyQuest | null> {
    const result = await this.pool.query<{ candidate: DailyQuest }>(
      `SELECT candidate
       FROM daily_quests,
         LATERAL jsonb_each(attempt_history || jsonb_build_object(attempt->>'id', attempt)) AS candidates(id, candidate)
       WHERE player_id = $1 AND quest_day = $2 AND attempt->>'status' <> 'completed'
         AND candidate->>'status' = 'active' AND candidate->'goal'->>'type' = 'swim'
         AND (candidate->>'startedAt')::bigint < $3 AND (candidate->>'expiresAt')::bigint >= $4
       LIMIT 1`,
      [playerId, day, startedAt, endedAt],
    );
    return result.rows[0]?.candidate ?? null;
  }

  async finish(playerId: string, quest: DailyQuest, status: 'completed' | 'abandoned', _now: number): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE daily_quests SET attempt = jsonb_set(
         CASE WHEN attempt->>'id' = $3 THEN attempt ELSE attempt_history -> $3 END,
         '{status}', to_jsonb($4::text))
       WHERE player_id = $1 AND quest_day = $2
         AND ((attempt->>'id' = $3 AND attempt->>'status' = 'active')
           OR ($4 = 'completed' AND attempt->>'status' <> 'completed'
               AND (attempt_history -> $3)->>'status' = 'active'))`,
      [playerId, quest.day, quest.id, status],
    );
    return result.rowCount === 1;
  }
}
