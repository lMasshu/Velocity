import { randomUUID } from 'node:crypto';
import type { IPlayerRepository } from '../../../core/ports/playerRepository.js';
import type {
  IPrivateMessageRepository,
  InboxEntry,
  NewPrivateMessage,
  PrivateMessage,
} from '../../../core/ports/privateMessageRepository.js';
import type { InMemorySocialRepository } from './inMemorySocialRepo.js';

function conversationKey(first: string, second: string): string {
  return [first, second].sort().join(':');
}

/** `readReceipt` : « Vu » actif chez les deux joueurs quand le destinataire l'a lu (#222). */
type StoredMessage = PrivateMessage & { position: number; unread: boolean; readReceipt: boolean };

function toMessage({ id, senderId, text, createdAt }: StoredMessage): PrivateMessage {
  return { id, senderId, text, createdAt };
}

export class InMemoryPrivateMessageRepository implements IPrivateMessageRepository {
  private readonly conversations = new Map<string, StoredMessage[]>();
  private readonly submissions = new Map<string, { peerId: string; message: StoredMessage }>();
  private position = 0;

  constructor(
    private readonly social: InMemorySocialRepository,
    private readonly players: Pick<IPlayerRepository, 'findById'>,
  ) {}

  async inbox(playerId: string, before: string | undefined, limit: number): Promise<InboxEntry[]> {
    const cursor = before === undefined ? Infinity : Number(before);
    const threads = await this.activeThreads(playerId);
    return threads
      .filter(({ latest }) => latest.position < cursor)
      .sort((first, second) => second.latest.position - first.latest.position)
      .slice(0, limit)
      .map(({ peer, latest, messages }) => ({
        position: String(latest.position),
        conversation: {
          peer,
          lastMessage: { ...toMessage(latest), text: latest.text.slice(0, 160) },
          unreadCount: messages.filter((message) => message.senderId === peer.id && message.unread).length,
        },
      }));
  }

  async countUnread(playerId: string): Promise<number> {
    const threads = await this.activeThreads(playerId);
    return threads.reduce((count, { peer, messages }) =>
      count + messages.filter((message) => message.senderId === peer.id && message.unread).length, 0);
  }

  async markRead(playerId: string, peerId: string, through: string): Promise<'marked' | 'forbidden' | 'not-found'> {
    if (!this.allowed(playerId, peerId)) return 'forbidden';
    const messages = this.conversations.get(conversationKey(playerId, peerId)) ?? [];
    const last = messages.find((message) => message.id === through);
    if (!last) return 'not-found';
    // Les deux réglages « Vu » sont figés à la lecture : lu pendant que l'un des deux l'avait
    // coupé, jamais « Vu », même une fois rallumé.
    const readReceipt = await this.bothShowReceipts(playerId, peerId);
    for (const message of messages) {
      if (message.senderId === peerId && message.unread && message.position <= last.position) {
        message.unread = false;
        message.readReceipt = readReceipt;
      }
    }
    return 'marked';
  }

  async list(
    playerId: string,
    peerId: string,
    before: string | undefined,
    limit: number,
  ): Promise<PrivateMessage[] | null> {
    if (!this.allowed(playerId, peerId)) return null;
    const messages = this.conversations.get(conversationKey(playerId, peerId)) ?? [];
    const end = before ? messages.findIndex((message) => message.id === before) : messages.length;
    if (end < 0) return [];
    // « Vu » réciproque : seulement si les deux joueurs l'ont laissé actif.
    const shown = await this.bothShowReceipts(playerId, peerId);
    return messages
      .slice(Math.max(0, end - limit), end)
      .reverse()
      .map((message) =>
        message.senderId === playerId && shown
          ? { ...toMessage(message), seen: !message.unread && message.readReceipt }
          : toMessage(message),
      );
  }

  async send(input: NewPrivateMessage): Promise<PrivateMessage | 'forbidden' | 'conflict'> {
    const { senderId, recipientId, clientMessageId, text } = input;
    if (!this.allowed(senderId, recipientId)) return 'forbidden';

    const submissionKey = `${senderId}:${clientMessageId}`;
    const existing = this.submissions.get(submissionKey);
    if (existing) {
      return existing.peerId === recipientId && existing.message.text === text
        ? toMessage(existing.message)
        : 'conflict';
    }

    const message = {
      id: randomUUID(), senderId, text, createdAt: new Date(), position: ++this.position, unread: true,
      readReceipt: true,
    };
    const key = conversationKey(senderId, recipientId);
    const messages = this.conversations.get(key) ?? [];
    messages.push(message);
    this.conversations.set(key, messages);
    this.submissions.set(submissionKey, { peerId: recipientId, message });
    return toMessage(message);
  }

  /** Conversations ouvertes avec un pair visible : `listFollowing` écarte les comptes restreints. */
  private async activeThreads(playerId: string) {
    const peers = await this.social.listFollowing(playerId);
    return peers.flatMap(({ id, username, avatarUrl, equippedFrame }) => {
      if (!this.allowed(playerId, id)) return [];
      const messages = this.conversations.get(conversationKey(playerId, id)) ?? [];
      const latest = messages.at(-1);
      return latest ? [{ peer: { id, username, avatarUrl, equippedFrame }, latest, messages }] : [];
    });
  }

  private async bothShowReceipts(playerId: string, peerId: string): Promise<boolean> {
    const [player, peer] = await Promise.all([this.players.findById(playerId), this.players.findById(peerId)]);
    return (player?.readReceipts ?? true) && (peer?.readReceipts ?? true);
  }

  private allowed(playerId: string, peerId: string): boolean {
    return playerId !== peerId &&
      this.social.isFollowing(playerId, peerId) &&
      this.social.isFollowing(peerId, playerId);
  }
}
