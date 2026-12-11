import { expect, it, vi } from 'vitest';
import {
  deliverPush, PUSH_PREVIEW_BYTES, PUSH_PREVIEW_CHARS, pushPreview, questCanStart, withContentConsent,
  type PushJob,
} from './pushDelivery.js';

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

it('previews the last five unread messages, oldest first, cut without breaking a character', () => {
  const messages = Array.from({ length: 7 }, (_, index) => ({ text: `  message ${index}  `, sentAt: 1_000 + index }));
  expect(JSON.parse(pushPreview(messages)!)).toEqual([2, 3, 4, 5, 6].map(index => ({
    text: `message ${index}`, sentAt: 1_000 + index,
  })));
  // Coupé en caractères, jamais au milieu d'un emoji.
  const long = pushPreview([{ text: '😀'.repeat(PUSH_PREVIEW_CHARS + 10), sentAt: 1 }]);
  expect(Array.from(JSON.parse(long!)[0].text)).toEqual([...Array(PUSH_PREVIEW_CHARS - 1).fill('😀'), '…']);
  expect(pushPreview([])).toBeUndefined();
});

it('drops the oldest messages before the FCM payload limit, never the latest one', () => {
  // Un caractère de contrôle prend 6 octets une fois échappé en JSON.
  const heavy = Array.from({ length: 5 }, (_, index) => ({ text: '\u0001'.repeat(PUSH_PREVIEW_CHARS), sentAt: index }));
  const preview = pushPreview(heavy)!;
  expect(new TextEncoder().encode(preview).length).toBeLessThanOrEqual(PUSH_PREVIEW_BYTES);
  const kept: { sentAt: number }[] = JSON.parse(preview);
  expect(kept.length).toBeLessThan(5);
  expect(kept.at(-1)?.sentAt).toBe(4);
});

it('sends the message preview only with the sender name, and only for a private message', async () => {
  const send = vi.fn().mockResolvedValue({ kind: 'accepted' });
  const preview = [{ text: 'Rendez-vous à 18 h', sentAt: 1_000 }];
  await deliverPush(job, { token: 'token', peerId: 'peer', senderName: 'RecetteA', preview }, { send }, now);
  expect(JSON.parse(send.mock.calls[0][1].messages)).toEqual(preview);
  await deliverPush(job, { token: 'token', peerId: 'peer', preview }, { send }, now);
  expect(send.mock.calls[1][1]).not.toHaveProperty('messages');
  await deliverPush({ ...job, category: 'quests' }, { token: 'token', senderName: 'RecetteA', preview }, { send }, now);
  expect(send.mock.calls[2][1]).not.toHaveProperty('messages');
  await deliverPush(job, { token: 'token', peerId: 'peer', senderName: 'RecetteA', preview: [] }, { send }, now);
  expect(send.mock.calls[3][1]).not.toHaveProperty('messages');
});

it('never cuts a composed emoji in the middle', () => {
  // Famille : cinq points de code liés par des ZWJ, qui ne forment qu'un seul symbole.
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
  const text = `${'a'.repeat(PUSH_PREVIEW_CHARS - 3)}${family} fin`;
  expect(JSON.parse(pushPreview([{ text, sentAt: 1 }])!)[0].text).toBe(`${'a'.repeat(PUSH_PREVIEW_CHARS - 3)}…`);
  // Pas d'espace avant les points de suspension.
  const words = `${'a'.repeat(PUSH_PREVIEW_CHARS - 2)} ${'b'.repeat(10)}`;
  expect(JSON.parse(pushPreview([{ text: words, sentAt: 1 }])!)[0].text).toBe(`${'a'.repeat(PUSH_PREVIEW_CHARS - 2)}…`);
});

it('clears the message content choice when the sender name or message alerts are turned off', () => {
  expect(withContentConsent({ messageSender: false })).toEqual({ messageSender: false, messageContent: false });
  expect(withContentConsent({ messages: false })).toEqual({ messages: false, messageContent: false });
  expect(withContentConsent({ messageSender: false, messageContent: true }))
    .toEqual({ messageSender: false, messageContent: false });
  expect(withContentConsent({ messageSender: true })).toEqual({ messageSender: true });
  expect(withContentConsent({ messageContent: true, quests: false })).toEqual({ messageContent: true, quests: false });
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
