import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { recordedActivity } from '../../../test/recordingFixture.js';
import { PgActivityRepository } from './pgActivityRepo.js';
import { PgPlayerRepository } from './pgPlayerRepo.js';
import { PgStravaConnection } from './pgStravaConnection.js';
import { PgStravaExports } from './pgStravaExports.js';

const database = process.env.TEST_DATABASE_URL;

describe.skipIf(!database)('Strava PostgreSQL', () => {
  it('resumes a single upload after restart and never repeats an uncertain submission', async () => {
    const pool = new pg.Pool({ connectionString: database });
    const players = new PgPlayerRepository(pool);
    const activities = new PgActivityRepository(pool);
    const connection = new PgStravaConnection(pool, {
      clientId: '123',
      clientSecret: 'test',
      callbackUrl: 'https://api.stride.example/api/strava/callback',
      returnUrl: 'https://stride.example/parametres',
      key: randomBytes(32),
    });
    const tag = randomUUID().slice(0, 8);
    const player = await players.create({
      username: `strava_${tag}`,
      email: `strava_${tag}@integration.test`,
      passwordHash: 'test',
      auth0Sub: null,
    });
    const athleteId = randomInt(100_000, 900_000);
    const upstream = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', upstream);
    try {
      const state = new URL(await connection.authorize(player.id)).searchParams.get('state')!;
      upstream.mockResolvedValueOnce(Response.json({
        athlete: { id: athleteId },
        access_token: 'first-token',
        refresh_token: 'first-refresh',
        expires_at: Math.floor(Date.now() / 1000) - 1,
      }));
      expect(await connection.complete(state, 'code')).toBe(true);
      expect(await connection.complete(state, 'code')).toBe(false);
      upstream.mockResolvedValueOnce(Response.json({
        access_token: 'new-token',
        refresh_token: 'new-refresh',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      }));
      expect(await Promise.all([connection.accessToken(player.id), connection.accessToken(player.id)]))
        .toEqual(['new-token', 'new-token']);
      expect(upstream).toHaveBeenCalledTimes(2);
      const stored = await pool.query('SELECT credentials FROM strava_connections WHERE player_id = $1', [player.id]);
      expect(stored.rows[0].credentials).not.toContain('new-token');

      const storeCourse = () => activities.create({
        ...recordedActivity(),
        id: randomUUID(),
        playerId: player.id,
        elevationGainMeters: 1,
        privacyRadiusMeters: 200,
        createdAt: new Date(),
      });
      const activity = await storeCourse();
      const firstProcess = new PgStravaExports(pool, activities, connection);
      await Promise.all([firstProcess.request(activity), firstProcess.request(activity)]);
      upstream.mockResolvedValueOnce(Response.json({ id_str: '2345', activity_id: null }));
      await Promise.all([firstProcess.tick(), firstProcess.tick()]);
      expect(await firstProcess.status(activity)).toEqual({ state: 'processing' });
      expect(upstream).toHaveBeenCalledTimes(3);
      const send = upstream.mock.calls[2][1];
      expect((send?.body as FormData).get('sport_type')).toBe('Run');

      await pool.query('UPDATE strava_exports SET next_attempt_at = now() WHERE activity_id = $1', [activity.id]);
      const afterRestart = new PgStravaExports(pool, activities, connection);
      upstream.mockResolvedValueOnce(Response.json({ activity_id: 67890 }));
      await afterRestart.tick();
      expect(upstream.mock.calls[3][0]).toBe('https://www.strava.com/api/v3/uploads/2345');
      expect(await afterRestart.request(activity)).toEqual({ state: 'published', activityId: '67890' });

      const uncertain = await storeCourse();
      await afterRestart.request(uncertain);
      upstream.mockRejectedValueOnce(new Error('upload response lost'));
      await afterRestart.tick();
      expect(await afterRestart.request(uncertain)).toEqual({ state: 'unknown' });
      await afterRestart.tick();
      expect(upstream).toHaveBeenCalledTimes(5);

      const queued = await storeCourse();
      await afterRestart.request(queued);
      upstream.mockResolvedValueOnce(Response.json({}));
      await connection.disconnect(player.id);
      expect(upstream.mock.calls[5][0]).toBe('https://www.strava.com/oauth/revoke');
      expect((upstream.mock.calls[5][1]?.body as URLSearchParams).get('token')).toBe('new-refresh');
      const newState = new URL(await connection.authorize(player.id)).searchParams.get('state')!;
      upstream.mockResolvedValueOnce(Response.json({
        athlete: { id: athleteId + 1_000_000 },
        access_token: 'other-token',
        refresh_token: 'other-refresh',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      }));
      expect(await connection.complete(newState, 'new-code')).toBe(true);
      await afterRestart.tick();
      expect(await afterRestart.status(queued)).toEqual({ state: 'ready' });
      expect(upstream).toHaveBeenCalledTimes(7);

      const refused = await storeCourse();
      await afterRestart.request(refused);
      upstream.mockResolvedValueOnce(Response.json({ message: 'Malformed file' }, { status: 400 }));
      await afterRestart.tick();
      expect(await afterRestart.status(refused)).toEqual({ state: 'failed' });
      expect(await afterRestart.request(refused)).toEqual({ state: 'queued' });
      upstream.mockResolvedValueOnce(Response.json({ message: 'duplicate of activity 123' }, { status: 400 }));
      await afterRestart.tick();
      expect(await afterRestart.request(refused)).toEqual({ state: 'unknown' });

      upstream.mockResolvedValueOnce(Response.json({}));
      await connection.disconnect(player.id);
      const readOnlyState = new URL(await connection.authorize(player.id)).searchParams.get('state')!;
      upstream.mockResolvedValueOnce(Response.json({
        athlete: { id: athleteId + 1_000_000 },
        access_token: 'read-only-token',
        refresh_token: 'read-only-refresh',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        scope: 'read activity:read',
      }));
      expect(await connection.complete(readOnlyState, 'read-only-code')).toBe(false);
      expect(await connection.connection(player.id)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      await pool.query('DELETE FROM players WHERE id = $1', [player.id]);
      await pool.end();
    }
  });

  it('envoie une sortie à vélo avec le type Strava « Ride »', async () => {
    const pool = new pg.Pool({ connectionString: database });
    const activities = new PgActivityRepository(pool);
    const connection = new PgStravaConnection(pool, {
      clientId: '123',
      clientSecret: 'test',
      callbackUrl: 'https://api.stride.example/api/strava/callback',
      returnUrl: 'https://stride.example/parametres',
      key: randomBytes(32),
    });
    const tag = randomUUID().slice(0, 8);
    const player = await new PgPlayerRepository(pool).create({
      username: `velo_${tag}`,
      email: `velo_${tag}@integration.test`,
      passwordHash: 'test',
      auth0Sub: null,
    });
    const upstream = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', upstream);
    try {
      const state = new URL(await connection.authorize(player.id)).searchParams.get('state')!;
      upstream.mockResolvedValueOnce(Response.json({
        athlete: { id: randomInt(100_000, 900_000) },
        access_token: 'token',
        refresh_token: 'refresh',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      }));
      expect(await connection.complete(state, 'code')).toBe(true);
      const ride = await activities.create({
        ...recordedActivity(),
        activityType: 'bike',
        id: randomUUID(),
        playerId: player.id,
        elevationGainMeters: 1,
        privacyRadiusMeters: 200,
        createdAt: new Date(),
      });
      const exports = new PgStravaExports(pool, activities, connection);
      expect(await exports.request(ride)).toEqual({ state: 'queued' });
      upstream.mockResolvedValueOnce(Response.json({ id_str: '4321', activity_id: null }));
      await exports.tick();
      const send = upstream.mock.calls[1][1];
      expect((send?.body as FormData).get('sport_type')).toBe('Ride');
      expect((send?.body as FormData).get('external_id')).toBe(`stride-quest-${ride.id}`);
    } finally {
      vi.unstubAllGlobals();
      await pool.query('DELETE FROM players WHERE id = $1', [player.id]);
      await pool.end();
    }
  });
});
