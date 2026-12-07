import { GoogleAuth } from 'google-auth-library';
import type { PushResult, PushTransport } from '../../core/services/pushDelivery.js';

function retryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : undefined;
}

export function firebasePushTransport(projectId: string): PushTransport {
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/firebase.messaging'] });
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
  return {
    async send(token, data, ttl): Promise<PushResult> {
      const signal = AbortSignal.timeout(15_000);
      let abort: (() => void) | undefined;
      try {
        const access = await Promise.race([
          auth.getAccessToken(),
          new Promise<never>((_, reject) => {
            abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort, { once: true });
          }),
        ]);
        if (!access) return { kind: 'temporary' };
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
          body: JSON.stringify({ message: {
            token, data, android: { ttl: `${Math.floor(ttl / 1000)}s`, priority: 'high' },
          } }),
          signal,
        });
        if (response.ok) return { kind: 'accepted' };
        const body = await response.json().catch(() => null) as {
          error?: { details?: { errorCode?: string }[] };
        } | null;
        if (response.status === 404 && body?.error?.details?.some(detail => detail.errorCode === 'UNREGISTERED')) {
          return { kind: 'invalid-token' };
        }
        if (response.status === 429 || response.status >= 500) {
          const delay = retryAfter(response.headers.get('retry-after'));
          return { kind: 'temporary', retryAfterMs: delay ?? (response.status === 429 ? 60_000 : undefined) };
        }
        return { kind: response.status === 401 || response.status === 403 ? 'temporary' : 'permanent' };
      } catch {
        return { kind: 'temporary' };
      } finally {
        if (abort) signal.removeEventListener('abort', abort);
      }
    },
  };
}
