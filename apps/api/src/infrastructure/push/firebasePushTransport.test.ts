import { afterEach, expect, it, vi } from 'vitest';
import { firebasePushTransport } from './firebasePushTransport.js';

vi.mock('google-auth-library', () => ({
  GoogleAuth: class { async getAccessToken() { return 'access'; } },
}));
afterEach(() => vi.unstubAllGlobals());

it('honours the FCM Retry-After header and uses data-only messages', async () => {
  const send = vi.fn().mockResolvedValue(new Response(null, {
    status: 503, headers: { 'Retry-After': '95' },
  }));
  vi.stubGlobal('fetch', send);
  const transport = firebasePushTransport('recipe');
  await expect(transport.send('recipient', { category: 'messages' }, 12_500))
    .resolves.toEqual({ kind: 'temporary', retryAfterMs: 95_000 });
  const [, request] = send.mock.calls[0];
  expect(request.signal).toBeInstanceOf(AbortSignal);
  expect(JSON.parse(request.body)).toEqual({
    message: { token: 'recipient', data: { category: 'messages' },
      android: { ttl: '12s', priority: 'high' } },
  });
});
