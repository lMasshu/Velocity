import { useCallback, useEffect, useMemo } from "react";
import {
  useConversationThread,
  type ConversationSource,
} from "../conversation/useConversationThread";
import { ApiError, apiClient } from "../../../services/apiClient";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import {
  GROUP_CHAT_MESSAGE_MAX_LENGTH,
  normalizeGroupChatMessageText,
  type GroupChatMessageDto,
  type GroupChatPlayerDto,
} from "../../../services/groupChatsDto";
import ConversationThread from "../conversation/ConversationThread";
import type { ConversationEntry } from "../conversation/conversationEntry";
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
    send: ({ clientMessageId, text }, signal) => {
      const normalized = normalizeGroupChatMessageText(text);
      if (normalized === null) {
        return Promise.reject(new UnsendableGroupMessage());
      }
      return apiClient.sendGroupChatMessage(
        groupId,
        { clientMessageId, text: normalized },
        signal,
      );
    },
    markRead: (through, signal) =>
      apiClient.markGroupChatRead(groupId, through, signal),
    // Le 404 du repère de lecture peut ne viser que le message : le relevé suivant tranchera.
    refusal: (error, operation) =>
      operation !== "read" && isGroupChatGone(error) ? UNAVAILABLE : null,
    // Réseau, panne ou 429 : rien ici, le prochain envoi reprend le même couple.
    rejection: (error) => {
      if (error instanceof UnsendableGroupMessage) {
        return "Ce message contient un caractère non autorisé. Modifie-le puis réessaie.";
      }
      if (
        error instanceof ApiError &&
        (error.status === 400 || error.status === 409)
      ) {
        return groupChatErrorMessage(error, MESSAGE_ERRORS);
      }
      return null;
    },
  };
}

/** Un message écrit devient une bulle signée ; un événement, une phrase centrée. */
function describeGroupMessage(
  message: GroupChatMessageDto,
  myId: string,
): ConversationEntry {
  if (message.type === "text") {
    return {
      kind: "message",
      id: message.id,
      createdAt: message.createdAt,
      author: {
        id: message.sender.id,
        username: message.sender.username,
        avatarUrl: message.sender.avatarUrl,
        frame: message.sender.equippedFrame,
      },
      text: message.text,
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
      empty={
        <>
          <GroupChatAvatars members={members} />
          <p>Écris un premier message au groupe.</p>
        </>
      }
    />
  );
}
