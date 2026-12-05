export const pushCategories = ['messages', 'quests', 'raids'] as const;
export type PushCategory = typeof pushCategories[number];
export type PushPreferences = Record<PushCategory | 'messageSender', boolean>;

export interface PushJob {
  eventId: string;
  installationId: string;
  bindingId: string;
  category: PushCategory;
  expiresAt: Date;
  lease: string;
  attempts: number;
}

export type PushResult =
  | { kind: 'accepted' | 'invalid-token' | 'permanent' }
  | { kind: 'temporary'; retryAfterMs?: number };

export interface PushTransport {
  send(token: string, data: Record<string, string>, ttlMs: number): Promise<PushResult>;
}

export async function deliverPush(
  job: PushJob,
  recipient: { token: string; peerId?: string; senderName?: string } | null,
  transport: PushTransport,
  now: Date,
): Promise<{ kind: 'accepted' | 'invalid-token' | 'discarded' } | { kind: 'retry'; at: Date }> {
  const ttl = job.expiresAt.getTime() - now.getTime();
  if (!recipient || ttl <= 0) return { kind: 'discarded' };
  const result = await transport.send(recipient.token, {
    version: '1',
    eventId: job.eventId,
    category: job.category,
    bindingId: job.bindingId,
    expiresAt: String(job.expiresAt.getTime()),
    ...(recipient.peerId ? { peerId: recipient.peerId } : {}),
    ...(job.category === 'messages' && recipient.senderName ? { senderName: recipient.senderName } : {}),
  }, ttl).catch((): PushResult => ({ kind: 'temporary' }));
  if (result.kind === 'accepted' || result.kind === 'invalid-token') return { kind: result.kind };
  if (result.kind === 'temporary') {
    const backoff = Math.min(900_000, 30_000 * 2 ** Math.min(job.attempts - 1, 5));
    const delay = Math.max(result.retryAfterMs ?? 0, backoff * (1 + Math.random() / 4));
    if (delay < ttl) return { kind: 'retry', at: new Date(now.getTime() + delay) };
  }
  return { kind: 'discarded' };
}

export function questCanStart(attempt: { status: string; expiresAt: number } | null, now: number): boolean {
  return !attempt || attempt.status === 'abandoned'
    || (attempt.status === 'active' && attempt.expiresAt <= now);
}
