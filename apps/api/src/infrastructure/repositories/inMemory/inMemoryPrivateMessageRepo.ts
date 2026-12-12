import { randomUUID } from 'node:crypto';
import type { IPlayerRepository } from '../../../core/ports/playerRepository.js';
import type {
  IPrivateMessageRepository,
  InboxEntry,
  NewPrivateMessage,
  PrivateMessage,
  PrivateMessageDeletion,
  PrivateMessageEdit,
  PrivateMessageEditRefusal,
} from '../../../core/ports/privateMessageRepository.js';
import {
  decideMessageDeletion,
  decideMessageEdit,
  DELETED_MESSAGE_TEXT,
  replyPreview,
} from '../../../core/services/messageEditing.js';
import type { InMemorySocialRepository } from './inMemorySocialRepo.js';

function conversationKey(first: string, second: string): string {
  return [first, second].sort().join(':');
}

/** Message tel que stocké, comme une ligne de `private_messages`. */
interface StoredMessage {
  id: string;
  senderId: string;
  /** `null` une fois supprimé pour tout le monde. */
  body: string | null;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
  /** Message cité de la même conversation, `null` une fois supprimé. */
  replyToId: string | null;
  position: number;
  unread: boolean;
  /** « Vu » actif chez les deux joueurs quand le destinataire l'a lu (#222). */
  readReceipt: boolean;
}

/** Message renvoyé par l'API ; `conversation` sert à lire le message cité. */
function toMessage(message: StoredMessage, conversation: readonly StoredMessage[]): PrivateMessage {
  const { id, senderId, createdAt } = message;
  if (message.deletedAt !== null || message.body === null) {
    return { id, senderId, text: DELETED_MESSAGE_TEXT, createdAt, editedAt: null, deleted: true, replyTo: null };
  }
  const quoted = message.replyToId === null
    ? undefined
    : conversation.find((candidate) => candidate.id === message.replyToId);
  return {
    id,
    senderId,
    text: message.body,
    createdAt,
    editedAt: message.editedAt,
    deleted: false,
    replyTo: quoted
      ? {
        id: quoted.id,
        senderId: quoted.senderId,
        text: quoted.body === null ? null : replyPreview(quoted.body),
        deleted: quoted.deletedAt !== null,
      }
      : null,
  };
}

/** Non-lu du destinataire : reçu de `peerId`, pas encore lu, et non supprimé. */
function isUnreadFrom(message: StoredMessage, peerId: string): boolean {
  return message.senderId === peerId && message.unread && message.deletedAt === null;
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
      .map(({ peer, latest, messages }) => {
        const lastMessage = toMessage(latest, messages);
        return {
          position: String(latest.position),
          conversation: {
            peer,
            lastMessage: { ...lastMessage, text: replyPreview(lastMessage.text) },
            unreadCount: messages.filter((message) => isUnreadFrom(message, peer.id)).length,
          },
        };
      });
  }

  async countUnread(playerId: string): Promise<number> {
    const threads = await this.activeThreads(playerId);
    return threads.reduce((count, { peer, messages }) =>
      count + messages.filter((message) => isUnreadFrom(message, peer.id)).length, 0);
  }

  async markRead(playerId: string, peerId: string, through: string): Promise<'marked' | 'unchanged' | 'forbidden' | 'not-found'> {
    if (!this.allowed(playerId, peerId)) return 'forbidden';
    const messages = this.conversations.get(conversationKey(playerId, peerId)) ?? [];
    const last = messages.find((message) => message.id === through);
    if (!last) return 'not-found';
    // Les deux réglages « Vu » sont figés à la lecture : lu pendant que l'un des deux l'avait
    // coupé, jamais « Vu », même une fois rallumé.
    const readReceipt = await this.bothShowReceipts(playerId, peerId);
    let changed = false;
    for (const message of messages) {
      if (message.senderId === peerId && message.unread && message.position <= last.position) {
        message.unread = false;
        message.readReceipt = readReceipt;
        changed = true;
      }
    }
    return changed ? 'marked' : 'unchanged';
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
    // Messages supprimés hors de la page, sans trace ; le repère, lui, peut en être un.
    const kept = messages.slice(0, end).filter((message) => message.deletedAt === null);
    return kept
      .slice(Math.max(0, kept.length - limit))
      .reverse()
      .map((message) =>
        message.senderId === playerId && shown
          ? { ...toMessage(message, messages), seen: !message.unread && message.readReceipt }
          : toMessage(message, messages),
      );
  }

  async send(input: NewPrivateMessage): Promise<PrivateMessage | 'forbidden' | 'conflict' | 'reply-unavailable'> {
    const { senderId, recipientId, clientMessageId, text } = input;
    const replyToId = input.replyToId ?? null;
    if (!this.allowed(senderId, recipientId)) return 'forbidden';

    const key = conversationKey(senderId, recipientId);
    const messages = this.conversations.get(key) ?? [];
    // Même identifiant d'envoi : le même message s'il vise le même joueur avec le même texte et
    // le même message cité ; un message modifié ou supprimé depuis n'a plus le même texte.
    const submissionKey = `${senderId}:${clientMessageId}`;
    const existing = this.submissions.get(submissionKey);
    if (existing) {
      const same = existing.peerId === recipientId &&
        existing.message.body === text &&
        existing.message.replyToId === replyToId;
      return same ? toMessage(existing.message, messages) : 'conflict';
    }

    if (replyToId !== null) {
      const quoted = messages.find((message) => message.id === replyToId);
      if (!quoted || quoted.deletedAt !== null) return 'reply-unavailable';
    }

    const message: StoredMessage = {
      id: randomUUID(), senderId, body: text, createdAt: new Date(), editedAt: null, deletedAt: null, replyToId,
      position: ++this.position, unread: true, readReceipt: true,
    };
    messages.push(message);
    this.conversations.set(key, messages);
    this.submissions.set(submissionKey, { peerId: recipientId, message });
    return toMessage(message, messages);
  }

  async edit(request: PrivateMessageEdit): Promise<PrivateMessage | PrivateMessageEditRefusal> {
    const { playerId, peerId, messageId, text, now } = request;
    if (!this.allowed(playerId, peerId)) return 'forbidden';
    const messages = this.conversations.get(conversationKey(playerId, peerId)) ?? [];
    const message = messages.find((candidate) => candidate.id === messageId);
    if (!message) return 'message-not-found';

    const decision = decideMessageEdit(message, playerId, text, now);
    if (decision === 'not-own-message') return 'message-not-found';
    if (decision === 'message-deleted' || decision === 'edit-window-closed') return decision;
    if (decision === 'edit') {
      message.body = text;
      message.editedAt = new Date(now);
    }
    return toMessage(message, messages);
  }

  async remove(request: PrivateMessageDeletion): Promise<'deleted' | 'forbidden' | 'message-not-found'> {
    const { playerId, peerId, messageId, now } = request;
    if (!this.allowed(playerId, peerId)) return 'forbidden';
    const messages = this.conversations.get(conversationKey(playerId, peerId)) ?? [];
    const message = messages.find((candidate) => candidate.id === messageId);
    if (!message) return 'message-not-found';

    const decision = decideMessageDeletion(message, playerId);
    if (decision === 'not-own-message') return 'message-not-found';
    if (decision === 'delete') {
      // Texte et message cité effacés ; l'heure de modification reste.
      message.body = null;
      message.replyToId = null;
      message.deletedAt = new Date(now);
    }
    return 'deleted';
  }

  /** Conversations ouvertes avec un pair visible : `listFollowing` écarte les comptes restreints. */
  private async activeThreads(playerId: string) {
    const peers = await this.social.listFollowing(playerId);
    return peers.flatMap(({ id, username, avatarUrl, equippedFrame }) => {
      if (!this.allowed(playerId, id)) return [];
      const messages = this.conversations.get(conversationKey(playerId, id)) ?? [];
      // Dernier message non supprimé : une conversation dont tout a été supprimé sort de la boîte.
      const latest = messages.filter((message) => message.deletedAt === null).at(-1);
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
