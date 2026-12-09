import type { Pool } from 'pg';
import type {
  AuthChallenge,
  AuthChallengeKind,
  AuthChallengeRepository,
} from '../../../core/services/authChallenges.js';

const MATCH = `id = $1 AND kind = $2 AND player_id IS NOT DISTINCT FROM $3::uuid
  AND expires_at > $4`;

export class PgAuthChallengeRepository implements AuthChallengeRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async insert(challenge: AuthChallenge, now: number): Promise<void> {
    await this.pool.query(
      `WITH expired AS (DELETE FROM auth_challenges WHERE expires_at <= $6)
       INSERT INTO auth_challenges (id, nonce, kind, player_id, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [challenge.id, challenge.nonce, challenge.kind, challenge.playerId, new Date(challenge.expiresAt), new Date(now)],
    );
  }

  async find(id: string, kind: AuthChallengeKind, playerId: string | null, now: number) {
    const { rows } = await this.pool.query<{ nonce: string; expires_at: Date }>(
      `SELECT nonce, expires_at FROM auth_challenges WHERE ${MATCH}`,
      [id, kind, playerId, new Date(now)],
    );
    const row = rows[0];
    return row ? { id, kind, playerId, nonce: row.nonce, expiresAt: row.expires_at.getTime() } : null;
  }

  async consume(id: string, kind: AuthChallengeKind, playerId: string | null, now: number) {
    const { rowCount } = await this.pool.query(
      `DELETE FROM auth_challenges WHERE ${MATCH}`,
      [id, kind, playerId, new Date(now)],
    );
    return rowCount === 1;
  }
}
