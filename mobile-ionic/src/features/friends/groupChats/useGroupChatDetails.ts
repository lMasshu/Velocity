import { messageRefusalOf } from "../conversation/messageActions";
import { useCallback } from "react";
import { ApiError, apiClient } from "../../../services/apiClient";
import type {
  GroupChatDetailsDto,
  GroupChatPlayerDto,
} from "../../../services/groupChatsDto";
import {
  useTeamResource,
  type TeamResourceControls,
} from "../../teams/useTeamResource";

/**
 * Discussion disparue pour moi : groupe supprimé au départ de son dernier membre, départ
 * depuis un autre appareil, ou groupe dont je ne fais pas partie. À n'appliquer qu'aux routes
 * dont le seul `404` est « Discussion introuvable. » (détail, page de messages, envoi,
 * renommage, départ) : l'ajout et le repère de lecture ont un autre `404`. Le `404`
 * `MESSAGE_NOT_FOUND` d'une modification ou d'une suppression ne vise que le message.
 */
export function isGroupChatGone(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 404 &&
    messageRefusalOf(error) === null
  );
}

/**
 * Autres membres que je vois, réduits au pseudo et à l'avatar, dans l'ordre de l'API : les
 * avatars du groupe (`GroupChatAvatars` en garde trois).
 */
export function otherGroupChatMembers(
  details: GroupChatDetailsDto | null,
): GroupChatPlayerDto[] {
  if (!details) return [];
  return details.members
    .filter((member) => !member.isMe)
    .map(({ player }) => ({
      id: player.id,
      username: player.username,
      avatarUrl: player.avatarUrl ?? null,
      equippedFrame: player.equippedFrame ?? null,
    }));
}

/**
 * Détail d'un groupe (nom actuel, membres que je vois, moi en tête), lu tant que l'écran est
 * affiché : à l'activation, à chaque `reload()` et quand `refreshKey` change. Un détail reçu
 * reste affiché pendant une relecture. `groupId` doit être vérifié (`isGroupChatId`) : `null`
 * ne lit rien.
 */
export function useGroupChatDetails(
  groupId: string | null,
  active: boolean,
  refreshKey: unknown = null,
): TeamResourceControls<GroupChatDetailsDto> {
  const load = useCallback(
    (signal: AbortSignal) =>
      groupId === null
        ? Promise.reject(new Error("Groupe inconnu."))
        : apiClient.getGroupChat(groupId, signal),
    [groupId],
  );
  return useTeamResource(load, active && groupId !== null, refreshKey);
}
