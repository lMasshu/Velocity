import { describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';

describe('Strava OAuth', () => {
  it('refuses to start an authorization for an anonymous visitor', async () => {
    const app = await buildApp({ jwtSecret: 'strava-test-secret-at-least-32-chars' });
    try {
      expect((await app.inject({ method: 'POST', url: '/api/strava/authorize' })).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('binds authorization to the authenticated player and consumes state on callback', async () => {
    const integration = {
      connection: vi.fn(),
      authorize: vi.fn().mockResolvedValue('https://www.strava.com/oauth/authorize?state=opaque'),
      complete: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
      disconnect: vi.fn(),
      returnUrl: 'https://stride.example/parametres',
    };
    const app = await buildApp({
      jwtSecret: 'strava-test-secret-at-least-32-chars',
      strava: integration,
    });
    try {
      const token = app.jwt.sign({ sub: 'player-1' });
      const start = await app.inject({
        method: 'POST',
        url: '/api/strava/authorize',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(start.json()).toEqual({ url: 'https://www.strava.com/oauth/authorize?state=opaque' });
      expect(integration.authorize).toHaveBeenCalledWith('player-1');
      const callback = '/api/strava/callback?state=opaque&code=code&scope=read,activity:write';
      expect((await app.inject({ url: callback })).headers.location).toBe(
        'https://stride.example/parametres?strava=connected',
      );
      expect(integration.complete).toHaveBeenCalledWith('opaque', 'code');
      expect((await app.inject({ url: callback })).headers.location).toBe(
        'https://stride.example/parametres?strava=failed',
      );
      await app.inject({ url: '/api/strava/callback?state=denied&error=access_denied' });
      expect(integration.complete).toHaveBeenLastCalledWith('denied', undefined);
    } finally {
      await app.close();
    }
  });
});
