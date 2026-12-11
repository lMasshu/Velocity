import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { passwordResetTokenHash } from '../../../core/services/passwordReset.js';
import { PgPasswordResetRepository } from './pgPasswordResetRepo.js';

const database = process.env.TEST_DATABASE_URL;

describe.skipIf(!database)('Liens de réinitialisation PostgreSQL', () => {
  const pool = new pg.Pool({ connectionString: database });
  const repo = new PgPasswordResetRepository(pool);
  afterAll(() => pool.end());

  const now = new Date('2026-12-01T10:00:00Z');
  const minutes = (n: number) => new Date(now.getTime() + n * 60_000);
  const hash = () => passwordResetTokenHash(randomUUID());
  const issue = (playerId: string, tokenHash: string, at = now) => repo.issue({
    playerId,
    tokenHash,
    expiresAt: new Date(at.getTime() + 30 * 60_000),
    now: at,
    windowStart: new Date(at.getTime() - 60 * 60_000),
    maxPerWindow: 3,
  });

  async function insertPlayer(passwordHash: string | null): Promise<string> {
    const id = randomUUID();
    await pool.query(
      'INSERT INTO players (id, username, email, password_hash, auth0_sub) VALUES ($1, $2, $3, $4, $5)',
      [id, id, `${id}@example.com`, passwordHash, passwordHash ? null : `google-oauth2|${id}`],
    );
    return id;
  }

  it('ne garde que le dernier lien, le consomme une fois et ferme les sessions', async () => {
    const playerId = await insertPlayer('ancien');
    try {
      const first = hash();
      const second = hash();
      expect(await issue(playerId, first)).toBe(true);
      expect(await issue(playerId, second, minutes(1))).toBe(true);
      expect(await repo.findPlayer(first, minutes(2))).toBeNull();
      expect(await repo.findPlayer(second, minutes(2))).toBe(playerId);

      const outcomes = await Promise.all([
        repo.consume(second, 'nouveau', minutes(2)),
        repo.consume(second, 'concurrent', minutes(2)),
      ]);
      expect(outcomes.filter(Boolean)).toEqual([playerId]);
      const { rows } = await pool.query(
        'SELECT password_hash, session_version FROM players WHERE id = $1', [playerId],
      );
      expect(rows[0]).toEqual({
        password_hash: outcomes[0] ? 'nouveau' : 'concurrent',
        session_version: 1,
      });
      expect(await repo.consume(second, 'rejoué', minutes(3))).toBeNull();

      const stored = await pool.query(
        'SELECT token_hash FROM password_reset_tokens WHERE user_id = $1', [playerId],
      );
      // Seules les empreintes sont stockées.
      expect(stored.rows.map((row) => row.token_hash).sort()).toEqual([first, second].sort());
    } finally {
      await pool.query('DELETE FROM players WHERE id = $1', [playerId]);
    }
  });

  it('refuse un lien expiré, limite les envois et ignore un compte sans mot de passe', async () => {
    const playerId = await insertPlayer('ancien');
    const googleOnly = await insertPlayer(null);
    try {
      const expired = hash();
      await issue(playerId, expired);
      expect(await repo.consume(expired, 'nouveau', minutes(30))).toBeNull();
      expect(await issue(playerId, hash(), minutes(31))).toBe(true);
      expect(await issue(playerId, hash(), minutes(32))).toBe(true);
      expect(await issue(playerId, hash(), minutes(33))).toBe(false);
      expect(await issue(playerId, hash(), minutes(61))).toBe(true);

      const google = hash();
      await issue(googleOnly, google);
      expect(await repo.consume(google, 'nouveau', minutes(1))).toBeNull();
      const { rows } = await pool.query(
        'SELECT used_at FROM password_reset_tokens WHERE token_hash = $1', [google],
      );
      expect(rows[0].used_at).toBeNull();
    } finally {
      await pool.query('DELETE FROM players WHERE id = ANY($1::uuid[])', [[playerId, googleOnly]]);
    }
  });
});
