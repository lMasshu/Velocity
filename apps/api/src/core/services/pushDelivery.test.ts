import { expect, it, vi } from 'vitest';
import { deliverPush, questCanStart, type PushJob } from './pushDelivery.js';

const now = new Date('2026-12-05T13:00:00Z');
const job: PushJob = {
  eventId: 'event', installationId: 'device', bindingId: 'binding', category: 'messages',
  expiresAt: new Date('2026-12-05T14:00:00Z'), lease: 'lease', attempts: 1,
};

it('does not contact FCM after preference, access or association has been revoked', async () => {
  const send = vi.fn();
  await expect(deliverPush(job, null, { send }, now)).resolves.toEqual({ kind: 'discarded' });
  expect(send).not.toHaveBeenCalled();
});

it('sends a generic envelope and bounds the retry by expiration', async () => {
  const send = vi.fn().mockResolvedValue({ kind: 'temporary', retryAfterMs: 7_200_000 });
  await expect(deliverPush(job, { token: 'token', peerId: 'peer' }, { send }, now))
    .resolves.toEqual({ kind: 'discarded' });
  expect(send).toHaveBeenCalledWith('token', {
    version: '1', eventId: 'event', bindingId: 'binding', category: 'messages',
    expiresAt: String(job.expiresAt.getTime()), peerId: 'peer',
  }, 3_600_000);
});

it('retries a transient failure without exceeding the challenge or raid deadline', async () => {
  const send = vi.fn().mockResolvedValue({ kind: 'temporary', retryAfterMs: 120_000 });
  await expect(deliverPush(job, { token: 'token' }, { send }, now))
    .resolves.toEqual({ kind: 'retry', at: new Date('2026-12-05T13:02:00Z') });
});

it('includes the opted-in sender name only for a private message', async () => {
  const send = vi.fn().mockResolvedValue({ kind: 'accepted' });
  const recipient = { token: 'token', peerId: 'peer', senderName: 'RecetteA' };
  await deliverPush(job, recipient, { send }, now);
  expect(send.mock.calls[0][1]).toMatchObject({ senderName: 'RecetteA' });
  await deliverPush({ ...job, category: 'quests' }, recipient, { send }, now);
  expect(send.mock.calls[1][1]).not.toHaveProperty('senderName');
});

it.each([
  [null, true],
  [{ status: 'abandoned', expiresAt: +now + 1 }, true],
  [{ status: 'active', expiresAt: +now }, true],
  [{ status: 'active', expiresAt: +now + 1 }, false],
  [{ status: 'completed', expiresAt: +now - 1 }, false],
] as const)('checks the daily quota before announcing an offer (%j)', (attempt, expected) => {
  expect(questCanStart(attempt, +now)).toBe(expected);
});
