import { useCallback, useMemo } from "react";
import PlayerAvatar from "../../components/PlayerAvatar";
import {
  ApiError,
  apiClient,
  type PrivateMessageDto,
  type PublicPlayerDto,
} from "../../services/apiClient";
import ConversationThread from "./conversation/ConversationThread";
import type { ConversationEntry } from "./conversation/conversationEntry";
import {
  useConversationThread,
  type ConversationSource,
} from "./conversation/useConversationThread";

const MAX_TEXT_LENGTH = 2000;

const NOT_MUTUAL = "Il faut vous suivre mutuellement pour discuter.";
// Joueur inconnu, bloqué ou sanctionné : le serveur ne dit pas lequel, l’écran non plus.
const UNAVAILABLE = "Cette conversation n’est plus disponible.";

/**
 * Accès d’une conversation privée à l’API. Un `403` (suivi retiré) ferme toujours la
 * conversation ; un `404` aussi, sauf pour le repère de lecture, qui peut ne viser que le
 * message : le prochain chargement dira si le joueur a disparu.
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
    refusal: (error, operation) => {
      if (!(error instanceof ApiError)) return null;
      if (error.status === 403) return NOT_MUTUAL;
      if (error.status === 404 && operation !== "read") return UNAVAILABLE;
      return null;
    },
    pushPeerId: peerId,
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
  const describe = useCallback(
    (message: PrivateMessageDto): ConversationEntry => ({
      kind: "message",
      id: message.id,
      createdAt: message.createdAt,
      author:
        message.senderId === myId
          ? { id: myId, username: "Toi" }
          : {
              id: peer.id,
              username: peer.username,
              avatarUrl: peer.avatarUrl,
              frame: peer.equippedFrame,
            },
      text: message.text,
      seen: message.seen,
    }),
    [myId, peer.avatarUrl, peer.equippedFrame, peer.id, peer.username],
  );

  return (
    <ConversationThread
      thread={thread}
      myId={myId}
      describe={describe}
      historyLabel="Messages de la conversation"
      maxLength={MAX_TEXT_LENGTH}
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
