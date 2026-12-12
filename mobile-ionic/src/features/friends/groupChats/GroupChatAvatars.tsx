import { IonIcon } from "@ionic/react";
import { peopleOutline } from "ionicons/icons";
import type { GroupChatPlayerDto } from "../../../services/groupChatsDto";
import PlayerAvatar from "../../../components/PlayerAvatar";
import "./GroupChats.css";

/** Avatars affichés au plus, comme l'aperçu de l'API. */
const MAX_AVATARS = 3;

/**
 * Pastille d'un groupe : les avatars de trois autres membres au plus, superposés, ou une
 * icône quand le lecteur n'en voit aucun. Décorative : le nom du groupe est écrit à côté.
 */
export default function GroupChatAvatars({
  members,
}: {
  members: readonly GroupChatPlayerDto[];
}) {
  const shown = members.slice(0, MAX_AVATARS);

  return (
    <span
      className="group-chat-avatars"
      data-count={shown.length}
      aria-hidden="true"
    >
      {shown.length === 0 ? (
        <span className="group-chat-avatar is-icon">
          <IonIcon icon={peopleOutline} />
        </span>
      ) : (
        shown.map((member) => (
          <PlayerAvatar
            key={member.id}
            username={member.username}
            avatarUrl={member.avatarUrl}
            className="group-chat-avatar"
          />
        ))
      )}
    </span>
  );
}
