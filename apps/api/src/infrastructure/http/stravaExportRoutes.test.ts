import { describe, expect, it, vi } from 'vitest';
import { buildTestApp, registerPlayer } from '../../test/testApp.js';
import { recordedActivity } from '../../test/recordingFixture.js';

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
});
