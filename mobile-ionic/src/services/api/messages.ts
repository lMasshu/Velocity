import {
  toMessageUnreadCounts,
  type MessageUnreadCountsDto,
} from "../groupChatsDto";
import { MessageSignalReader, type MessageSignal } from "../messageSignals";
import type { MessagePeerDto } from "./players";
import {
  isDateString,
  isJsonObject,
  isMessagePeer,
  isNonNegativeCount,
  isSameId,
  isUnknownArray,
  requireValid,
  responseField,
} from "./validation";
import { FriendActivityApi } from "./friendActivity";

/** Message cité par une réponse, réduit à ses 160 premiers caractères. */
export interface PrivateMessageQuoteDto {
  id: string;
  senderId: string;
  /** `null` si le message cité a été supprimé. */
  text: string | null;
  deleted: boolean;
}

export interface PrivateMessageDto {
  id: string;
  senderId: string;
  /**
   * Texte du message. L'API ne renvoie plus les messages supprimés ; une API antérieure les
   * renvoyait avec « Message supprimé ».
   */
  text: string;
  createdAt: string;
  /** « Vu » : lu par le destinataire, sur mes messages d'une conversation seulement. */
  seen?: boolean;
  /** Dernière modification ; `null` jamais modifié, supprimé, ou face à une API antérieure. */
  editedAt: string | null;
  /** Supprimé pour tout le monde ; `false` face à une API antérieure. */
  deleted: boolean;
  /** Message cité ; `null` sans réponse, cité effacé avec son compte, ou API antérieure. */
  replyTo: PrivateMessageQuoteDto | null;
}

/** Corps de `POST /api/friends/:id/messages`. */
export interface NewPrivateMessageDto {
  /** UUID tiré pour ce message, gardé avec son texte et sa cible à chaque réessai. */
  clientMessageId: string;
  text: string;
  /** Message auquel celui-ci répond ; absent hors réponse. */
  replyToId?: string;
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

/** Champ absent (API antérieure) ou nul. */
function isMissing(value: unknown): value is null | undefined {
  return value === undefined || value === null;
}

function toPrivateMessageQuote(value: unknown): PrivateMessageQuoteDto | null {
  if (!isJsonObject(value)) return null;

  const { id, senderId, text, deleted } = value;
  if (
    typeof id !== "string" ||
    typeof senderId !== "string" ||
    typeof deleted !== "boolean" ||
    (text !== null && typeof text !== "string")
  ) {
    return null;
  }

  // Un message cité supprimé n'a plus de texte, quoi qu'en dise la réponse.
  return { id, senderId, text: deleted ? null : text, deleted };
}

/**
 * Message recopié champ par champ. Une API antérieure ne renvoie ni `editedAt`, ni `deleted`,
 * ni `replyTo` (comptés `null`, `false`, `null`) ; présents, ils doivent avoir le bon type,
 * sinon le message est illisible.
 */
export function toPrivateMessage(value: unknown): PrivateMessageDto | null {
  if (!isJsonObject(value)) return null;

  const { id, senderId, text, createdAt, seen, editedAt, deleted, replyTo } =
    value;
  if (
    typeof id !== "string" ||
    typeof senderId !== "string" ||
    typeof text !== "string" ||
    !isDateString(createdAt) ||
    (seen !== undefined && typeof seen !== "boolean") ||
    (!isMissing(editedAt) && !isDateString(editedAt)) ||
    (deleted !== undefined && typeof deleted !== "boolean")
  ) {
    return null;
  }

  const quote = isMissing(replyTo) ? null : toPrivateMessageQuote(replyTo);
  if (!isMissing(replyTo) && quote === null) return null;

  const isDeleted = deleted === true;
  return {
    id,
    senderId,
    text,
    createdAt,
    ...(seen === undefined ? {} : { seen }),
    editedAt: isDeleted || isMissing(editedAt) ? null : editedAt,
    deleted: isDeleted,
    replyTo: isDeleted ? null : quote,
  };
}

/** Tous les messages lisibles, sinon `null` : un seul message illisible rend la page illisible. */
function toPrivateMessages(value: unknown): PrivateMessageDto[] | null {
  if (!isUnknownArray(value)) return null;

  const messages = value.map(toPrivateMessage);
  return messages.every((message) => message !== null) ? messages : null;
}

function toMessageThread(value: unknown): MessageThreadDto | null {
  if (!isJsonObject(value)) return null;

  const { peer, unreadCount } = value;
  const lastMessage = toPrivateMessage(value.lastMessage);
  return isMessagePeer(peer) && lastMessage && isNonNegativeCount(unreadCount)
    ? { peer, lastMessage, unreadCount }
    : null;
}

/** Message d'une réponse `{ message }` (envoi, modification). */
function readPrivateMessage(data: unknown): PrivateMessageDto {
  return requireValid(
    toPrivateMessage(responseField(data, "message")),
    "Message invalide.",
  );
}

/** Chemin d'un message de la conversation avec ce joueur. */
function privateMessagePath(playerId: string, messageId: string): string {
  return `/api/friends/${encodeURIComponent(playerId)}/messages/${encodeURIComponent(messageId)}`;
}

/**
 * Silence au-delà duquel le flux est tenu pour coupé : le serveur écrit « : ping » toutes les
 * 20 s, donc deux pings manqués et une marge.
 */
export const MESSAGE_STREAM_SILENCE_MS = 45_000;

/** Prochain morceau du flux, ou rejet si rien n'arrive dans `ms`. */
function readBefore<T>(
  reader: ReadableStreamDefaultReader<T>,
  ms: number,
): Promise<ReadableStreamReadResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Flux de messagerie muet.")), ms);
  });
  return Promise.race([reader.read(), silence]).finally(() =>
    clearTimeout(timer),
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
    const messages = toPrivateMessages(responseField(data, "messages"));
    const nextCursor = responseField(data, "nextCursor");
    if (!messages || (nextCursor !== null && typeof nextCursor !== "string")) {
      throw new Error("Historique de conversation invalide.");
    }
    return { messages, nextCursor };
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
    const list = responseField(data, "conversations");
    const conversations = isUnknownArray(list) ? list.map(toMessageThread) : [];
    const nextCursor = responseField(data, "nextCursor");
    if (
      !isUnknownArray(list) ||
      !conversations.every((thread) => thread !== null) ||
      (nextCursor !== null && typeof nextCursor !== "string")
    ) {
      throw new Error("Boîte de réception invalide.");
    }
    return { conversations, nextCursor };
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

  /**
   * Envoie un message, en réponse à `replyToId` s'il est donné. Le même `clientMessageId`
   * avec le même texte et la même cible renvoie le même message : réessayer avec ce trio.
   */
  async sendPrivateMessage(
    playerId: string,
    message: NewPrivateMessageDto,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(
      `/api/friends/${encodeURIComponent(playerId)}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Le corps est strict : `replyToId` n'est transmis que pour une réponse.
        body: JSON.stringify({
          clientMessageId: message.clientMessageId,
          text: message.text,
          ...(message.replyToId === undefined
            ? {}
            : { replyToId: message.replyToId }),
        }),
        signal,
      },
    );
  }

  /**
   * Modifie un de mes messages de moins de 15 minutes et renvoie le message enregistré.
   * Refus propres au message : `MESSAGE_NOT_FOUND`, `EDIT_WINDOW_CLOSED`, `MESSAGE_DELETED`.
   */
  async editPrivateMessage(
    playerId: string,
    messageId: string,
    text: string,
    signal?: AbortSignal,
  ): Promise<PrivateMessageDto> {
    const response = await this.authorizedFetch(
      privateMessagePath(playerId, messageId),
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal,
      },
    );
    const message = readPrivateMessage(await response.json());
    if (!isSameId(message.id, messageId)) throw new Error("Message invalide.");
    return message;
  }

  /** « En train d'écrire » : signal au joueur, rien n'est stocké (`204`). */
  async sendPrivateTyping(
    playerId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(
      `/api/friends/${encodeURIComponent(playerId)}/typing`,
      { method: "POST", signal },
    );
  }

  /**
   * Flux temps réel de la messagerie, lu par `fetch` pour envoyer l'en-tête `Authorization`.
   * `onOpen` est appelé une fois le flux accepté, `onSignal` pour chaque signal valide. La
   * promesse se résout quand le serveur ferme le flux : `renewal` s'il l'a annoncé par
   * « : renouvellement » (session revérifiée toutes les 5 minutes), sinon `closed`. Elle se
   * rejette sur un refus (`ApiError`), une coupure, l'abandon par `signal`, ou un flux muet
   * depuis `MESSAGE_STREAM_SILENCE_MS` : une connexion à moitié ouverte (serveur ou VPN coupé
   * sans fermeture) ferait sinon attendre la lecture indéfiniment, flux tenu pour connecté.
   */
  async watchMessageEvents(
    signal: AbortSignal,
    handlers: { onOpen: () => void; onSignal: (event: MessageSignal) => void },
  ): Promise<"renewal" | "closed"> {
    const response = await this.authorizedFetch("/api/messages/events", {
      headers: { Accept: "text/event-stream" },
      signal,
    });
    const body = response.body;
    if (!body) throw new Error("Flux de messagerie indisponible.");

    const reader = body.getReader();
    const decoder = new TextDecoder();
    const signals = new MessageSignalReader();
    handlers.onOpen();
    try {
      for (;;) {
        const { done, value } = await readBefore(
          reader,
          MESSAGE_STREAM_SILENCE_MS,
        );
        if (done) return signals.renewalAnnounced ? "renewal" : "closed";
        for (const event of signals.push(
          decoder.decode(value, { stream: true }),
        )) {
          handlers.onSignal(event);
        }
      }
    } catch (error) {
      // Ferme la connexion sous-jacente : relâcher le lecteur seul la laisserait ouverte.
      reader.cancel().catch(() => undefined);
      throw error;
    } finally {
      reader.releaseLock();
    }
  }

  /** Supprime un de mes messages pour tout le monde ; déjà supprimé, rien ne change. */
  async deletePrivateMessage(
    playerId: string,
    messageId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(privateMessagePath(playerId, messageId), {
      method: "DELETE",
      signal,
    });
  }
}
