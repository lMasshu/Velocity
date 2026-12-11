import { useCallback, useEffect, useMemo } from "react";
import {
  useConversationThread,
  type ConversationSource,
} from "../conversation/useConversationThread";
import { ApiError, apiClient } from "../../../services/apiClient";
import { isSameId } from "../../../services/api/validation";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import {
  GROUP_CHAT_MESSAGE_MAX_LENGTH,
  normalizeGroupChatMessageText,
  type GroupChatMessageDto,
  type GroupChatPlayerDto,
} from "../../../services/groupChatsDto";
import ConversationThread from "../conversation/ConversationThread";
import type {
  ConversationAuthor,
  ConversationEntry,
} from "../conversation/conversationEntry";
import GroupChatAvatars from "./GroupChatAvatars";
import {
  groupChatErrorMessage,
  type GroupChatErrorTexts,
} from "./groupChatErrors";
import { groupChatEventText } from "./groupChatText";
import { isGroupChatGone } from "./useGroupChatDetails";

/** Saisie que l'API refuserait (caractère de contrôle) : arrêtée avant l'envoi. */
class UnsendableGroupMessage extends Error {}

/** Refus d'un seul message (`400`, `409`) : la discussion reste ouverte, le brouillon aussi. */
const MESSAGE_ERRORS: GroupChatErrorTexts = {
  invalid: `Le message doit contenir de 1 à ${formatMetricNumber(GROUP_CHAT_MESSAGE_MAX_LENGTH)} caractères.`,
  fallback: "Ce message ne peut pas être envoyé. Modifie-le puis réessaie.",
};

/** Refus d'une modification (`400`, `409` imprévu) : le champ garde le texte modifié. */
const EDIT_ERRORS: GroupChatErrorTexts = {
  invalid: MESSAGE_ERRORS.invalid,
  fallback: "Cette modification ne peut pas être enregistrée.",
};

/** Texte d'un message supprimé, le même que celui de l'API. */
const DELETED_TEXT = "Message supprimé";

/** Texte normalisé comme le fait l'API, ou refus avant l'envoi. */
function normalizedOrReject(text: string): Promise<string> {
  const normalized = normalizeGroupChatMessageText(text);
  return normalized === null
    ? Promise.reject(new UnsendableGroupMessage())
    : Promise.resolve(normalized);
}

/** Jamais affiché : la page remplace aussitôt la discussion par son écran dédié. */
const UNAVAILABLE = "Cette discussion n’est plus disponible.";

/**
 * Accès d'une discussion de groupe à l'API. Le texte envoyé est normalisé comme le fait
 * l'API (tabulations, fins de ligne) : un réessai repart avec le même couple. Pas de
 * `pushPeerId` : les groupes n'envoient pas de notification push.
 */
function groupConversation(
  groupId: string,
): ConversationSource<GroupChatMessageDto> {
  return {
    load: (before, signal) =>
      apiClient.getGroupChatMessages(groupId, before, signal),
    send: ({ clientMessageId, text, replyToId }, signal) =>
      normalizedOrReject(text).then((normalized) =>
        apiClient.sendGroupChatMessage(
          groupId,
          {
            clientMessageId,
            text: normalized,
            ...(replyToId === undefined ? {} : { replyToId }),
          },
          signal,
        ),
      ),
    markRead: (through, signal) =>
      apiClient.markGroupChatRead(groupId, through, signal),
    edit: (messageId, text, signal) =>
      normalizedOrReject(text).then((normalized) =>
        apiClient.editGroupChatMessage(groupId, messageId, normalized, signal),
      ),
    remove: (messageId, signal) =>
      apiClient.deleteGroupChatMessage(groupId, messageId, signal),
    asDeleted: (message) =>
      message.type === "text"
        ? {
            ...message,
            text: DELETED_TEXT,
            editedAt: null,
            deleted: true,
            replyTo: null,
          }
        : message,
    // Le 404 du repère de lecture peut ne viser que le message : le relevé suivant tranchera.
    // Un refus propre à un message (`MESSAGE_NOT_FOUND`…) ne ferme pas non plus la discussion.
    refusal: (error, operation) =>
      operation !== "read" && isGroupChatGone(error) ? UNAVAILABLE : null,
    // Réseau, panne ou 429 : rien ici, le prochain envoi reprend le même couple.
    rejection: (error, operation) => {
      if (error instanceof UnsendableGroupMessage) {
        return "Ce message contient un caractère non autorisé. Modifie-le puis réessaie.";
      }
      if (
        error instanceof ApiError &&
        (error.status === 400 || error.status === 409)
      ) {
        return groupChatErrorMessage(
          error,
          operation === "edit" ? EDIT_ERRORS : MESSAGE_ERRORS,
        );
      }
      return null;
    },
    matches: (signal) =>
      signal.type === "group" && isSameId(signal.groupId, groupId),
    typist: (signal) =>
      signal.type === "typing" &&
      "groupId" in signal &&
      isSameId(signal.groupId, groupId)
        ? signal.playerId
        : null,
    senderOf: (message) => (message.type === "text" ? message.sender.id : null),
    sendTyping: (signal) => apiClient.sendGroupChatTyping(groupId, signal),
  };
}

function groupAuthor(player: GroupChatPlayerDto): ConversationAuthor {
  return {
    id: player.id,
    username: player.username,
    avatarUrl: player.avatarUrl,
    frame: player.equippedFrame,
  };
}

/** Un message écrit devient une bulle signée ; un événement, une phrase centrée. */
function describeGroupMessage(
  message: GroupChatMessageDto,
  myId: string,
): ConversationEntry {
  if (message.type === "text") {
    const quote = message.replyTo;
    return {
      kind: "message",
      id: message.id,
      createdAt: message.createdAt,
      author: groupAuthor(message.sender),
      text: message.text,
      edited: message.editedAt !== null,
      deleted: message.deleted,
      replyTo: quote && {
        id: quote.id,
        author: quote.sender && groupAuthor(quote.sender),
        text: quote.text,
        state: quote.state,
      },
    };
  }
  return {
    kind: "event",
    id: message.id,
    createdAt: message.createdAt,
    text: groupChatEventText(message, myId),
  };
}

/** Événement le plus récent chargé (renommage, arrivée, départ), ou null. */
function latestEventId(
  messages: readonly GroupChatMessageDto[] | undefined,
): string | null {
  if (!messages) return null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].type !== "text") return messages[index].id;
  }
  return null;
}

export interface GroupConversationProps {
  groupId: string;
  myId: string;
  /** Autres membres visibles, pour les avatars de l'état vide (trois au plus). */
  members: readonly GroupChatPlayerDto[];
  /** Discussion disparue (`404`) : la page affiche son écran dédié et démonte celle-ci. */
  onUnavailable: () => void;
  /** Nouvel événement chargé : la page relit le nom et les membres de son en-tête. */
  onLatestEvent: (eventId: string) => void;
}

/**
 * Discussion d'un groupe ouverte : relevé, pages précédentes, repère de lecture et envoi
 * viennent de `useConversationThread`, l'affichage de `ConversationThread`. À monter avec
 * `key={groupId}`, et seulement quand sa page est affichée : le relevé ne regarde que la
 * visibilité du document.
 */
export default function GroupConversation({
  groupId,
  myId,
  members,
  onUnavailable,
  onLatestEvent,
}: GroupConversationProps) {
  const source = useMemo(() => groupConversation(groupId), [groupId]);
  const thread = useConversationThread(source);
  const eventId = latestEventId(thread.page?.messages);
  const describe = useCallback(
    (message: GroupChatMessageDto) => describeGroupMessage(message, myId),
    [myId],
  );
  // Membre qui écrit, d'après les détails du groupe déjà chargés ; à défaut, l'écran cherche
  // parmi les auteurs des messages, sans requête de plus.
  const typingAuthor = useCallback(
    (playerId: string): ConversationAuthor | null => {
      const member = members.find((item) => isSameId(item.id, playerId));
      return member ? groupAuthor(member) : null;
    },
    [members],
  );

  useEffect(() => {
    if (thread.denied) onUnavailable();
  }, [onUnavailable, thread.denied]);

  useEffect(() => {
    if (eventId !== null) onLatestEvent(eventId);
  }, [eventId, onLatestEvent]);

  // Le relevé s'arrête avec le démontage que la page fait suivre.
  if (thread.denied) return null;

  return (
    <ConversationThread
      thread={thread}
      myId={myId}
      describe={describe}
      historyLabel="Messages du groupe"
      maxLength={GROUP_CHAT_MESSAGE_MAX_LENGTH}
      showAuthorNames
      typingAuthor={typingAuthor}
      empty={
        <>
          <GroupChatAvatars members={members} />
          <p>Écris un premier message au groupe.</p>
        </>
      }
    />
  );
}
