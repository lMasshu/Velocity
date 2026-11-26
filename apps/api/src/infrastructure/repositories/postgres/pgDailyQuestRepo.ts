import type { Pool } from 'pg';
import type { DailyQuest, DailyQuestRepository } from '../../../core/services/dailyQuest.js';

export class PgDailyQuestRepository implements DailyQuestRepository {
  constructor(private readonly pool: Pool) {}

  async get(playerId: string, day: string): Promise<DailyQuest | null> {
    const result = await this.pool.query<{ attempt: DailyQuest }>(
      'SELECT attempt FROM daily_quests WHERE player_id = $1 AND quest_day = $2',
      [playerId, day],
    );
    return result.rows[0]?.attempt ?? null;
  }

  async start(playerId: string, quest: DailyQuest): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO daily_quests (player_id, quest_day, attempt)
       VALUES ($1, $2, $3)
       ON CONFLICT (player_id, quest_day) DO UPDATE SET attempt = EXCLUDED.attempt
       WHERE daily_quests.attempt->>'status' = 'abandoned'
          OR (daily_quests.attempt->>'status' = 'active'
              AND (daily_quests.attempt->>'expiresAt')::bigint <= $4)`,
      [playerId, quest.day, quest, quest.startedAt],
    );
    return result.rowCount === 1;
  }

  async finish(playerId: string, quest: DailyQuest, status: 'completed' | 'abandoned', now: number): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE daily_quests SET attempt = jsonb_set(attempt, '{status}', to_jsonb($4::text))
       WHERE player_id = $1 AND quest_day = $2 AND attempt->>'id' = $3
         AND attempt->>'status' = 'active'
         AND ($4 = 'abandoned' OR (attempt->>'expiresAt')::bigint > $5)`,
      [playerId, quest.day, quest.id, status, now],
    );
    return result.rowCount === 1;
  }
}
