import type { Pool, PoolClient } from 'pg';
import type {
  PasswordResetIssue,
  PasswordResetRepository,
} from '../../../core/ports/passwordResetRepository.js';

/** Un lien qui n'est ni utilisé ni expiré, ni remplacé par un plus récent (expiré à sa création). */
const VALID = 'token_hash = $1 AND used_at IS NULL AND expires_at > $2';

export class PgPasswordResetRepository implements PasswordResetRepository {
  constructor(private readonly pool: Pool) {}

  async issue(request: PasswordResetIssue): Promise<boolean> {
    return this.transaction(async (client) => {
      // Deux demandes simultanées pour le même compte ne dépassent pas le quota.
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('password-reset:' || $1, 0))`,
        [request.playerId],
      );
      // Les liens expirés sortis de la fenêtre ne servent plus ni au quota ni à la connexion.
      await client.query(
        'DELETE FROM password_reset_tokens WHERE created_at < $1 AND expires_at <= $2',
        [request.windowStart, request.now],
      );
      const { rows } = await client.query<{ recent: number }>(
        `SELECT count(*)::int AS recent FROM password_reset_tokens
          WHERE user_id = $1 AND created_at >= $2`,
        [request.playerId, request.windowStart],
      );
      if (rows[0].recent >= request.maxPerWindow) return false;
      await client.query(
        `UPDATE password_reset_tokens SET expires_at = $2
          WHERE user_id = $1 AND used_at IS NULL AND expires_at > $2`,
        [request.playerId, request.now],
      );
      await client.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_at)
         VALUES ($1, $2, $3, $4)`,
        [request.playerId, request.tokenHash, request.expiresAt, request.now],
      );
      return true;
    });
  }

  async findPlayer(tokenHash: string, now: Date): Promise<string | null> {
    const { rows } = await this.pool.query<{ user_id: string }>(
      `SELECT user_id FROM password_reset_tokens WHERE ${VALID}`,
      [tokenHash, now],
    );
    return rows[0]?.user_id ?? null;
  }

  async consume(tokenHash: string, passwordHash: string, now: Date): Promise<string | null> {
    return this.transaction(async (client) => {
      // FOR UPDATE départage deux utilisations simultanées du même lien : la seconde
      // attend la première, puis ne le trouve plus valide.
      const changed = await client.query<{ id: string }>(
        `UPDATE players SET password_hash = $3, session_version = session_version + 1
          WHERE password_hash IS NOT NULL
            AND id = (SELECT user_id FROM password_reset_tokens WHERE ${VALID} FOR UPDATE)
          RETURNING id`,
        [tokenHash, now, passwordHash],
      );
      const playerId = changed.rows[0]?.id;
      if (!playerId) return null;
      await client.query(
        'UPDATE password_reset_tokens SET used_at = $2 WHERE token_hash = $1',
        [tokenHash, now],
      );
      await client.query(
        `UPDATE password_reset_tokens SET expires_at = $2
          WHERE user_id = $1 AND used_at IS NULL AND expires_at > $2`,
        [playerId, now],
      );
      return playerId;
    });
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
