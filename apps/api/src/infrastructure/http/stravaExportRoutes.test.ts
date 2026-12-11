import { describe, expect, it, vi } from 'vitest';
import { buildTestApp, registerPlayer } from '../../test/testApp.js';
import { recordedActivity } from '../../test/recordingFixture.js';
import { ACTIVITY_TYPES } from '../../core/entities/activity.js';
import { STRAVA_SPORT_TYPES } from '../../core/services/activityGpx.js';

describe('Strava export', () => {
  it('only queues an export for the owner and returns the saved status', async () => {
    const request = vi.fn().mockResolvedValue({ state: 'queued' });
    const status = vi.fn().mockResolvedValue({ state: 'published', activityId: '123' });
    const app = await buildTestApp({ stravaExports: { request, status } });
    try {
      const { headers } = await registerPlayer(app);
      const created = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers,
        payload: recordedActivity(),
      });
      expect(created.statusCode).toBe(201);
      const id = created.json().activityId;
      const url = `/api/activities/${id}/strava-export`;
      const otherToken = app.jwt.sign({ sub: 'other-player' });
      expect((await app.inject({
        method: 'POST',
        url,
        headers: { authorization: `Bearer ${otherToken}` },
      })).statusCode).toBe(404);
      expect(request).not.toHaveBeenCalled();
      expect((await app.inject({ method: 'POST', url, headers })).json()).toEqual({ state: 'queued' });
      expect(request).toHaveBeenCalledWith(expect.objectContaining({ id }));
      expect((await app.inject({ url, headers })).json()).toEqual({ state: 'published', activityId: '123' });
    } finally {
      await app.close();
    }
  });

  it('exporte vers Strava toute sortie GPS, pas seulement les courses', async () => {
    const request = vi.fn().mockResolvedValue({ state: 'queued' });
    const app = await buildTestApp({ stravaExports: { request, status: vi.fn() } });
    try {
      const { headers } = await registerPlayer(app);
      const created = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers,
        payload: { ...recordedActivity(), activityType: 'bike' },
      });
      expect(created.statusCode).toBe(201);
      const id = created.json().activityId;
      expect((await app.inject({ url: `/api/activities/${id}/gpx`, headers })).statusCode).toBe(200);
      const exported = await app.inject({ method: 'POST', url: `/api/activities/${id}/strava-export`, headers });
      expect(exported.json()).toEqual({ state: 'queued' });
      expect(request).toHaveBeenCalledWith(expect.objectContaining({ id, activityType: 'bike' }));
    } finally {
      await app.close();
    }
  });

  it('associe chaque sport de l’appli à un type d’activité Strava', () => {
    // Valeurs de `sport_type` documentées par Strava pour l'envoi d'un fichier.
    const stravaSportTypes = ['Run', 'TrailRun', 'Walk', 'Hike', 'Ride', 'MountainBikeRide', 'Swim', 'NordicSki'];
    for (const sport of ACTIVITY_TYPES) {
      expect(stravaSportTypes, sport).toContain(STRAVA_SPORT_TYPES[sport]);
    }
    expect(STRAVA_SPORT_TYPES.bike).toBe('Ride');
    expect(STRAVA_SPORT_TYPES.trail).toBe('TrailRun');
  });
});
