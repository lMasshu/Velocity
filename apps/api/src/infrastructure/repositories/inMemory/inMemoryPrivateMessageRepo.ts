import { randomUUID } from 'node:crypto';
import type {
  IPrivateMessageRepository,
  NewPrivateMessage,
  PrivateConversation,
  PrivateMessage,
} from '../../../core/ports/privateMessageRepository.js';
import type { InMemorySocialRepository } from './inMemorySocialRepo.js';

function conversationKey(first: string, second: string): string {
  return [first, second].sort().join(':');
}

type StoredMessage = PrivateMessage & { position: number; unread: boolean };

function toMessage({ id, senderId, text, createdAt }: StoredMessage): PrivateMessage {
  return { id, senderId, text, createdAt };
}

export class InMemoryPrivateMessageRepository implements IPrivateMessageRepository {
  private readonly conversations = new Map<string, StoredMessage[]>();
  private readonly submissions = new Map<string, { peerId: string; message: StoredMessage }>();
  private position = 0;

  constructor(private readonly social: InMemorySocialRepository) {}

  async inbox(playerId: string, before: string | undefined, limit: number): Promise<PrivateConversation[]> {
    const cursor = before ? this.cursorPosition(playerId, before) : Infinity;
    if (cursor === undefined) return [];

    const threads = await this.activeThreads(playerId);
    return threads
      .filter(({ latest }) => latest.position < cursor)
      .sort((first, second) => second.latest.position - first.latest.position)
      .slice(0, limit)
      .map(({ peer, latest, messages }) => ({
        peer,
        lastMessage: { ...toMessage(latest), text: latest.text.slice(0, 160) },
        unreadCount: messages.filter((message) => message.senderId === peer.id && message.unread).length,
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
    for (const message of messages) {
      if (message.senderId === peerId && message.position <= last.position) message.unread = false;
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
    return messages.slice(Math.max(0, end - limit), end).reverse().map(toMessage);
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
    };
    const key = conversationKey(senderId, recipientId);
    const messages = this.conversations.get(key) ?? [];
    messages.push(message);
    this.conversations.set(key, messages);
    this.submissions.set(submissionKey, { peerId: recipientId, message });
    return toMessage(message);
  }

  /**
   * Position du message repère d'une page de la boîte de réception, pris dans une conversation
   * encore ouverte (suivi réciproque). Comme en PostgreSQL, le pair n'y est pas filtré : une
   * page commencée reste valable s'il est sanctionné entre-temps.
   */
  private cursorPosition(playerId: string, messageId: string): number | undefined {
    for (const [key, messages] of this.conversations) {
      const message = messages.find(({ id }) => id === messageId);
      if (!message) continue;
      const [first, second] = key.split(':');
      const peerId = first === playerId ? second : second === playerId ? first : null;
      return peerId && this.allowed(playerId, peerId) ? message.position : undefined;
    }
    return undefined;
  }

  /** Conversations ouvertes avec un pair visible : `listFollowing` écarte les comptes restreints. */
  private async activeThreads(playerId: string) {
    const peers = await this.social.listFollowing(playerId);
    return peers.flatMap(({ id, username, avatarUrl }) => {
      if (!this.allowed(playerId, id)) return [];
      const messages = this.conversations.get(conversationKey(playerId, id)) ?? [];
      const latest = messages.at(-1);
      return latest ? [{ peer: { id, username, avatarUrl }, latest, messages }] : [];
    });
  }

  private allowed(playerId: string, peerId: string): boolean {
    return playerId !== peerId &&
      this.social.isFollowing(playerId, peerId) &&
      this.social.isFollowing(peerId, playerId);
  }
}
