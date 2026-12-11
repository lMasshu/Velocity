import { useCallback } from "react";
import { useMessageUnread } from "../../../data/messageUnread";
import { apiClient } from "../../../services/apiClient";
import type { MessageUnreadCountsDto } from "../../../services/groupChatsDto";
import { useTeamResource } from "../../teams/useTeamResource";

const NO_UNREAD: MessageUnreadCountsDto = {
  unreadCount: 0,
  groupUnreadCount: 0,
};

/**
 * Non-lus des onglets Conversations et Groupes. La pastille de l'application ne connaît
 * que leur somme, relue toutes les 5 s : les compteurs séparés ne sont demandés que lorsque
 * l'écran est affiché et que cette somme change. Une somme nulle se passe de requête. Un
 * échec garde les derniers compteurs connus ; `null` tant qu'aucun n'est connu.
 */
export function useUnreadByTab(active: boolean): MessageUnreadCountsDto | null {
  const { unreadCount } = useMessageUnread();
  const load = useCallback(
    (signal: AbortSignal) => apiClient.getUnreadMessageCounts(signal),
    [],
  );
  const { resource } = useTeamResource(
    load,
    active && unreadCount > 0,
    unreadCount,
  );

  if (unreadCount === 0) return NO_UNREAD;
  return resource.status === "ready" ? resource.data : null;
}
