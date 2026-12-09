import type { Pool } from 'pg';
import type { WebAuthnCredential } from '@simplewebauthn/server';

export class PgPasskeyRepository {
  constructor(private readonly pool: Pool) {}

  async find(id: string) {
    const { rows } = await this.pool.query<{ player_id: string; public_key: Buffer; counter: string }>(
      `SELECT player_id, public_key, counter FROM player_passkeys WHERE credential_id = $1`,
      [id],
    );
    const row = rows[0];
    return row ? {
      playerId: row.player_id,
      credential: { id, publicKey: new Uint8Array(row.public_key), counter: Number(row.counter) },
    } : null;
  }

  async list(playerId: string) {
    const { rows } = await this.pool.query<{ id: string; createdAt: Date }>(
      `SELECT credential_id AS id, created_at AS "createdAt" FROM player_passkeys
       WHERE player_id = $1 ORDER BY created_at, credential_id`,
      [playerId],
    );
    return rows;
  }

  async register(attemptId: string, playerId: string, credential: WebAuthnCredential, now: Date) {
    const { rowCount } = await this.pool.query(
      `WITH consumed AS (
         DELETE FROM auth_challenges WHERE id = $1 AND player_id = $2
         AND kind = 'passkey-registration' AND expires_at > $6 RETURNING player_id
       )
       INSERT INTO player_passkeys (credential_id, player_id, public_key, counter)
       SELECT $3, player_id, $4, $5 FROM consumed ON CONFLICT DO NOTHING`,
      [attemptId, playerId, credential.id, Buffer.from(credential.publicKey), credential.counter, now],
    );
    return rowCount === 1;
  }

  async accept(attemptId: string, playerId: string, credential: WebAuthnCredential, newCounter: number, now: Date) {
    const { rowCount } = await this.pool.query(
      `WITH consumed AS (
         DELETE FROM auth_challenges WHERE id = $1 AND player_id IS NULL
         AND kind = 'passkey-login' AND expires_at > $6 RETURNING id
       )
       UPDATE player_passkeys SET counter = $5
       WHERE credential_id = $2 AND player_id = $3 AND counter = $4
       AND EXISTS (SELECT 1 FROM consumed)`,
      [attemptId, credential.id, playerId, credential.counter, newCounter, now],
    );
    return rowCount === 1;
  }

  async remove(playerId: string, id: string, googleLoginAvailable = false): Promise<'removed' | 'missing' | 'last'> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ fallback: boolean }>(
        `SELECT (password_hash IS NOT NULL OR ($2 AND starts_with(auth0_sub, 'google-oauth2|'))) AS fallback
         FROM players WHERE id = $1 FOR UPDATE`,
        [playerId, googleLoginAvailable],
      );
      const keys = await client.query<{ credential_id: string }>(
        'SELECT credential_id FROM player_passkeys WHERE player_id = $1',
        [playerId],
      );
      let outcome: 'removed' | 'missing' | 'last' = 'missing';
      if (keys.rows.some((key) => key.credential_id === id)) {
        outcome = 'last';
        if (rows[0]?.fallback || keys.rows.length > 1) {
          await client.query('DELETE FROM player_passkeys WHERE player_id = $1 AND credential_id = $2', [playerId, id]);
          outcome = 'removed';
        }
      }
      await client.query('COMMIT');
      return outcome;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
