import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { StravaConnection } from '../../http/stravaRoutes.js';

const credentialsSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_at: z.number().int().positive(),
});
const authorizationSchema = credentialsSchema.extend({
  athlete: z.object({ id: z.number().int().positive() }),
  scope: z.string().optional(),
});
type Credentials = z.infer<typeof credentialsSchema>;

const stateHash = (state: string) => createHash('sha256').update(state).digest('hex');
const stravaOrigin = 'https://www.strava.com';

export class PgStravaConnection implements StravaConnection {
  constructor(
    private readonly pool: Pool,
    private readonly config: {
      clientId: string;
      clientSecret: string;
      callbackUrl: string;
      returnUrl: string;
      key: Buffer;
    },
  ) {}

  get returnUrl(): string {
    return this.config.returnUrl;
  }

  async connection(playerId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ athlete_id: string }>(
      'SELECT athlete_id FROM strava_connections WHERE player_id = $1',
      [playerId],
    );
    return rows[0]?.athlete_id ?? null;
  }

  async authorize(playerId: string): Promise<string> {
    const state = randomBytes(32).toString('base64url');
    await this.pool.query(
      `INSERT INTO strava_oauth_states (player_id, state_hash, expires_at)
       VALUES ($1, $2, now() + interval '10 minutes')
       ON CONFLICT (player_id) DO UPDATE
       SET state_hash = EXCLUDED.state_hash, expires_at = EXCLUDED.expires_at, consumed = false`,
      [playerId, stateHash(state)],
    );
    const url = new URL('/oauth/authorize', stravaOrigin);
    url.search = new URLSearchParams({
      client_id: this.config.clientId,
      response_type: 'code',
      redirect_uri: this.config.callbackUrl,
      scope: 'activity:write',
      state,
    }).toString();
    return url.href;
  }

  async complete(state: string, code?: string): Promise<boolean> {
    const hash = stateHash(state);
    const { rows } = await this.pool.query<{ player_id: string }>(
      `UPDATE strava_oauth_states SET consumed = true
       WHERE state_hash = $1 AND NOT consumed AND expires_at > now()
       RETURNING player_id`,
      [hash],
    );
    const playerId = rows[0]?.player_id;
    if (!playerId || !code) return false;

    const authorization = authorizationSchema.parse(
      await this.exchange({ code, grant_type: 'authorization_code' }),
    );
    if (authorization.scope !== undefined && !authorization.scope.split(/[,\s]+/).includes('activity:write')) {
      return false;
    }
    const athleteId = String(authorization.athlete.id);
    const result = await this.pool.query(
      `INSERT INTO strava_connections (player_id, athlete_id, credentials)
       SELECT player_id, $2, $3 FROM strava_oauth_states
       WHERE state_hash = $1 FOR UPDATE
       ON CONFLICT DO NOTHING`,
      [hash, athleteId, this.encrypt(playerId, credentialsSchema.parse(authorization))],
    );
    return result.rowCount === 1;
  }

  async disconnect(playerId: string): Promise<void> {
    await this.pool.query('DELETE FROM strava_oauth_states WHERE player_id = $1', [playerId]);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ credentials: string }>(
        'SELECT credentials FROM strava_connections WHERE player_id = $1 FOR UPDATE',
        [playerId],
      );
      if (rows[0]) {
        const { refresh_token } = this.decrypt(playerId, rows[0].credentials);
        const auth = Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64');
        const response = await fetch(`${stravaOrigin}/oauth/revoke`, {
          method: 'POST',
          headers: { Authorization: `Basic ${auth}` },
          body: new URLSearchParams({ token: refresh_token, token_type_hint: 'refresh_token' }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error('Strava deauthorization failed');
        await client.query('DELETE FROM strava_connections WHERE player_id = $1', [playerId]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async accessToken(playerId: string, athleteId?: string): Promise<string | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ credentials: string }>(
        `SELECT credentials FROM strava_connections
         WHERE player_id = $1 AND ($2::text IS NULL OR athlete_id = $2) FOR UPDATE`,
        [playerId, athleteId ?? null],
      );
      let credentials: Credentials | undefined = rows[0]
        ? this.decrypt(playerId, rows[0].credentials)
        : undefined;
      if (credentials && credentials.expires_at <= Date.now() / 1000 + 60) {
        const renewed = await this.exchange({
          grant_type: 'refresh_token',
          refresh_token: credentials.refresh_token,
        });
        if (renewed === null) {
          await client.query('DELETE FROM strava_connections WHERE player_id = $1', [playerId]);
          credentials = undefined;
        } else {
          credentials = credentialsSchema.parse(renewed);
          await client.query('UPDATE strava_connections SET credentials = $2 WHERE player_id = $1', [
            playerId,
            this.encrypt(playerId, credentials),
          ]);
        }
      }
      await client.query('COMMIT');
      return credentials?.access_token ?? null;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async exchange(fields: Record<string, string>): Promise<unknown> {
    const response = await fetch(`${stravaOrigin}/oauth/token`, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        ...fields,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401 || (response.status === 400 && fields.grant_type === 'refresh_token')) {
      return null;
    }
    if (!response.ok) throw new Error('Strava token exchange failed');
    return response.json();
  }

  private encrypt(playerId: string, credentials: Credentials): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.config.key, iv);
    cipher.setAAD(Buffer.from(playerId));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(credentials)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
  }

  private decrypt(playerId: string, encrypted: string): Credentials {
    const payload = Buffer.from(encrypted, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', this.config.key, payload.subarray(0, 12));
    decipher.setAAD(Buffer.from(playerId));
    decipher.setAuthTag(payload.subarray(12, 28));
    const plaintext = Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]);
    return credentialsSchema.parse(JSON.parse(plaintext.toString('utf8')));
  }
}
