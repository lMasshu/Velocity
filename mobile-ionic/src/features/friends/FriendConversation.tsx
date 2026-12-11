import { useCallback, useMemo } from "react";
import PlayerAvatar from "../../components/PlayerAvatar";
import {
  ApiError,
  apiClient,
  type PrivateMessageDto,
  type PublicPlayerDto,
} from "../../services/apiClient";
import { isSameId } from "../../services/api/validation";
import ConversationThread from "./conversation/ConversationThread";
import type {
  ConversationAuthor,
  ConversationEntry,
} from "./conversation/conversationEntry";
import { messageRefusalOf } from "./conversation/messageActions";
import {
  useConversationThread,
  type ConversationSource,
} from "./conversation/useConversationThread";

const MAX_TEXT_LENGTH = 2000;

const NOT_MUTUAL = "Il faut vous suivre mutuellement pour discuter.";
// Joueur inconnu, bloqué ou sanctionné : le serveur ne dit pas lequel, l’écran non plus.
const UNAVAILABLE = "Cette conversation n’est plus disponible.";

/** Texte d’un message supprimé, le même que celui de l’API. */
const DELETED_TEXT = "Message supprimé";

/**
 * Accès d’une conversation privée à l’API. Un `403` (suivi retiré) ferme toujours la
 * conversation ; un `404` aussi, sauf pour le repère de lecture, qui peut ne viser que le
 * message (le prochain chargement dira si le joueur a disparu), et sauf un refus propre à un
 * message (`MESSAGE_NOT_FOUND`…), qui laisse la conversation ouverte.
 */
function privateConversation(
  peerId: string,
): ConversationSource<PrivateMessageDto> {
  return {
    load: (before, signal) =>
      apiClient.getPrivateMessages(peerId, before, signal),
    send: (submission, signal) =>
      apiClient.sendPrivateMessage(peerId, submission, signal),
    markRead: (through, signal) =>
      apiClient.markPrivateMessagesRead(peerId, through, signal),
    edit: (messageId, text, signal) =>
      apiClient.editPrivateMessage(peerId, messageId, text, signal),
    remove: (messageId, signal) =>
      apiClient.deletePrivateMessage(peerId, messageId, signal),
    asDeleted: (message) => ({
      ...message,
      text: DELETED_TEXT,
      editedAt: null,
      deleted: true,
      replyTo: null,
    }),
    refusal: (error, operation) => {
      if (!(error instanceof ApiError) || messageRefusalOf(error)) return null;
      if (error.status === 403) return NOT_MUTUAL;
      if (error.status === 404 && operation !== "read") return UNAVAILABLE;
      return null;
    },
    pushPeerId: peerId,
    matches: (signal) =>
      signal.type === "conversation" && isSameId(signal.peerId, peerId),
    typist: (signal) =>
      signal.type === "typing" &&
      "peerId" in signal &&
      isSameId(signal.peerId, peerId)
        ? peerId
        : null,
    senderOf: (message) => message.senderId,
    sendTyping: (signal) => apiClient.sendPrivateTyping(peerId, signal),
  };
}

export default function FriendConversation({
  peer,
  myId,
}: {
  peer: PublicPlayerDto;
  myId: string;
}) {
  const source = useMemo(() => privateConversation(peer.id), [peer.id]);
  const thread = useConversationThread(source);
  const typingAuthor = useCallback(
    (playerId: string): ConversationAuthor | null =>
      playerId === peer.id
        ? {
            id: peer.id,
            username: peer.username,
            avatarUrl: peer.avatarUrl,
            frame: peer.equippedFrame,
          }
        : null,
    [peer.avatarUrl, peer.equippedFrame, peer.id, peer.username],
  );
  const describe = useCallback(
    (message: PrivateMessageDto): ConversationEntry => {
      const authorOf = (senderId: string): ConversationAuthor =>
        senderId === myId
          ? { id: myId, username: "Toi" }
          : {
              id: peer.id,
              username: peer.username,
              avatarUrl: peer.avatarUrl,
              frame: peer.equippedFrame,
            };
      const quote = message.replyTo;
      return {
        kind: "message",
        id: message.id,
        createdAt: message.createdAt,
        author: authorOf(message.senderId),
        text: message.text,
        seen: message.seen,
        edited: message.editedAt !== null,
        deleted: message.deleted,
        replyTo: quote && {
          id: quote.id,
          author: authorOf(quote.senderId),
          text: quote.text,
          state: quote.deleted ? "deleted" : "visible",
        },
      };
    },
    [myId, peer.avatarUrl, peer.equippedFrame, peer.id, peer.username],
  );

  return (
    <ConversationThread
      thread={thread}
      myId={myId}
      describe={describe}
      historyLabel="Messages de la conversation"
      maxLength={MAX_TEXT_LENGTH}
      typingAuthor={typingAuthor}
      empty={
        <>
          <PlayerAvatar
            username={peer.username}
            avatarUrl={peer.avatarUrl}
            frame={peer.equippedFrame}
            className="friend-detail-avatar"
          />
          <p>Écris un premier message à {peer.username}.</p>
        </>
      }
    />
  );
}
