import pg from 'pg';
import { tolerateIdleClientErrors } from './poolErrors.js';

export function connectErasureJournal(databaseUrl: string, journalUrl: string | undefined): pg.Pool {
  if (!journalUrl) throw new Error('Un journal d’effacement hors sauvegarde applicative est requis.');
  const identity = (value: string) => {
    const url = new URL(value);
    return `${url.hostname}:${url.port || '5432'}${url.pathname}`;
  };
  if (identity(databaseUrl) === identity(journalUrl)) {
    throw new Error('Le journal d’effacement doit utiliser une autre base PostgreSQL.');
  }
  return tolerateIdleClientErrors(new pg.Pool({ connectionString: journalUrl }), 'journal d’effacement');
}

export class PgErasureJournal {
  constructor(private readonly pool: pg.Pool) {}

  async record(playerId: string, requestId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO privacy_erasure_journal (player_id, request_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`, [playerId, requestId],
    );
  }

  async after(cursor: string | null): Promise<Array<{ player_id: string; request_id: string }>> {
    const result = await this.pool.query<{ player_id: string; request_id: string }>(
      `SELECT player_id, request_id FROM privacy_erasure_journal
       WHERE $1::uuid IS NULL OR player_id > $1 ORDER BY player_id LIMIT 100`, [cursor],
    );
    return result.rows;
  }
}
