import {
  toMessageUnreadCounts,
  type MessageUnreadCountsDto,
} from "../groupChatsDto";
import type { MessagePeerDto } from "./players";
import { isMessagePeer, isNonNegativeCount, requireValid } from "./validation";
import { FriendActivityApi } from "./friendActivity";

export interface PrivateMessageDto {
  id: string;
  senderId: string;
  text: string;
  createdAt: string;
  /** « Vu » : lu par le destinataire, sur mes messages d'une conversation seulement. */
  seen?: boolean;
}

export interface PrivateMessagePageDto {
  messages: PrivateMessageDto[];
  nextCursor: string | null;
}

export interface MessageThreadDto {
  peer: MessagePeerDto;
  lastMessage: PrivateMessageDto;
  unreadCount: number;
}

export interface MessageInboxDto {
  conversations: MessageThreadDto[];
  nextCursor: string | null;
}

function isPrivateMessage(value: unknown): value is PrivateMessageDto {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "senderId" in value &&
    typeof value.senderId === "string" &&
    "text" in value &&
    typeof value.text === "string" &&
    "createdAt" in value &&
    typeof value.createdAt === "string" &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    (!("seen" in value) || typeof value.seen === "boolean")
  );
}

function isMessageThread(value: unknown): value is MessageThreadDto {
  return (
    typeof value === "object" &&
    value !== null &&
    "peer" in value &&
    isMessagePeer(value.peer) &&
    "lastMessage" in value &&
    isPrivateMessage(value.lastMessage) &&
    "unreadCount" in value &&
    isNonNegativeCount(value.unreadCount)
  );
}

export class MessagesApi extends FriendActivityApi {
  async getPrivateMessages(
    playerId: string,
    before?: string,
    signal?: AbortSignal,
  ): Promise<PrivateMessagePageDto> {
    const query = before ? `?${new URLSearchParams({ before })}` : "";
    const response = await this.authorizedFetch(
      `/api/friends/${encodeURIComponent(playerId)}/messages${query}`,
      { method: "GET", signal },
    );
    const data: unknown = await response.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("messages" in data) ||
      !Array.isArray(data.messages) ||
      !data.messages.every(isPrivateMessage) ||
      !("nextCursor" in data) ||
      (data.nextCursor !== null && typeof data.nextCursor !== "string")
    ) {
      throw new Error("Historique de conversation invalide.");
    }
    return { messages: data.messages, nextCursor: data.nextCursor };
  }

  async getMessageInbox(
    before?: string,
    signal?: AbortSignal,
  ): Promise<MessageInboxDto> {
    const query = before ? `?${new URLSearchParams({ before })}` : "";
    const response = await this.authorizedFetch(`/api/messages/inbox${query}`, {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("conversations" in data) ||
      !Array.isArray(data.conversations) ||
      !data.conversations.every(isMessageThread) ||
      !("nextCursor" in data) ||
      (data.nextCursor !== null && typeof data.nextCursor !== "string")
    ) {
      throw new Error("Boîte de réception invalide.");
    }
    return { conversations: data.conversations, nextCursor: data.nextCursor };
  }

  /**
   * Pastille Messages : non-lus 1 à 1 et de groupe additionnés. Une API antérieure aux
   * groupes ne renvoie que les premiers.
   */
  async getUnreadMessageCount(signal?: AbortSignal): Promise<number> {
    const { unreadCount, groupUnreadCount } =
      await this.getUnreadMessageCounts(signal);
    return unreadCount + groupUnreadCount;
  }

  /** Non-lus séparés, pour les onglets Conversations (1 à 1) et Groupes de l'écran Messages. */
  async getUnreadMessageCounts(
    signal?: AbortSignal,
  ): Promise<MessageUnreadCountsDto> {
    const response = await this.authorizedFetch("/api/messages/unread-count", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toMessageUnreadCounts(data),
      "Compteur de messages invalide.",
    );
  }

  async markPrivateMessagesRead(
    playerId: string,
    through: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(
      `/api/friends/${encodeURIComponent(playerId)}/messages/read-state`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ through }),
        signal,
      },
    );
  }

  async sendPrivateMessage(
    playerId: string,
    message: { clientMessageId: string; text: string },
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(
      `/api/friends/${encodeURIComponent(playerId)}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(message),
        signal,
      },
    );
  }
}
