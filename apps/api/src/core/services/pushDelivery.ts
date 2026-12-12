export const pushCategories = ['messages', 'quests', 'raids'] as const;
export type PushCategory = typeof pushCategories[number];
export type PushPreferences = Record<PushCategory | 'messageSender' | 'messageContent', boolean>;

// Aperçu des messages (option du destinataire, coupée par défaut) : les derniers non lus,
// 120 points de code au plus chacun. FCM refuse une charge de plus de 4 096 octets, dont
// le reste de l'enveloppe prend moins de 400.
export const PUSH_PREVIEW_MESSAGES = 5;
export const PUSH_PREVIEW_CHARS = 120;
export const PUSH_PREVIEW_BYTES = 3_000;

export interface PushPreviewMessage {
  text: string;
  sentAt: number;
}

const graphemes = new Intl.Segmenter('fr', { granularity: 'grapheme' });

// Coupe entre deux symboles affichés : un emoji composé (famille, drapeau, teinte de peau)
// part entier ou pas du tout. La borne reste en points de code pour le contrôle natif.
function previewExcerpt(text: string): string {
  const trimmed = text.trim();
  if (Array.from(trimmed).length <= PUSH_PREVIEW_CHARS) return trimmed;
  let excerpt = '';
  let length = 0;
  for (const { segment } of graphemes.segment(trimmed)) {
    const size = Array.from(segment).length;
    if (length + size > PUSH_PREVIEW_CHARS - 1) break;
    excerpt += segment;
    length += size;
  }
  return `${excerpt.trimEnd()}…`;
}

// Couper les alertes de messages ou le nom de l'expéditeur efface aussi le choix du contenu :
// le texte ne repart jamais par Firebase sans un nouveau geste explicite du joueur.
export function withContentConsent(changes: Partial<PushPreferences>): Partial<PushPreferences> {
  return changes.messages === false || changes.messageSender === false
    ? { ...changes, messageContent: false }
    : changes;
}

// Messages du plus ancien au plus récent ; les plus anciens sautent d'abord si la charge
// dépasse le budget, le plus récent restant toujours.
export function pushPreview(messages: PushPreviewMessage[]): string | undefined {
  let kept = messages.slice(-PUSH_PREVIEW_MESSAGES)
    .map(message => ({ text: previewExcerpt(message.text), sentAt: message.sentAt }));
  let encoded = JSON.stringify(kept);
  while (kept.length > 1 && new TextEncoder().encode(encoded).length > PUSH_PREVIEW_BYTES) {
    kept = kept.slice(1);
    encoded = JSON.stringify(kept);
  }
  return kept.length ? encoded : undefined;
}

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
  recipient: { token: string; peerId?: string; senderName?: string; preview?: PushPreviewMessage[] } | null,
  transport: PushTransport,
  now: Date,
): Promise<{ kind: 'accepted' | 'invalid-token' | 'discarded' } | { kind: 'retry'; at: Date }> {
  const ttl = job.expiresAt.getTime() - now.getTime();
  if (!recipient || ttl <= 0) return { kind: 'discarded' };
  // Jamais de texte sans le nom de l'expéditeur : la notification montrerait des messages sans auteur.
  const messages = job.category === 'messages' && recipient.senderName && recipient.preview
    ? pushPreview(recipient.preview) : undefined;
  const result = await transport.send(recipient.token, {
    version: '1',
    eventId: job.eventId,
    category: job.category,
    bindingId: job.bindingId,
    expiresAt: String(job.expiresAt.getTime()),
    ...(recipient.peerId ? { peerId: recipient.peerId } : {}),
    ...(job.category === 'messages' && recipient.senderName ? { senderName: recipient.senderName } : {}),
    ...(messages ? { messages } : {}),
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
