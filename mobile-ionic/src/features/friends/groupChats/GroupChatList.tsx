import { IonIcon } from "@ionic/react";
import { addOutline, peopleOutline } from "ionicons/icons";
import { useCallback, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { useMessageFeed } from "../../../data/messageEvents";
import {
  unreadMessagesLabel,
  useMessageUnread,
} from "../../../data/messageUnread";
import { apiClient } from "../../../services/apiClient";
import {
  GROUP_CHAT_MAX_MEMBERS,
  type GroupChatSummaryDto,
} from "../../../services/groupChatsDto";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import { formatRelativeTime } from "../../../services/relativeTime";
import { formatMemberCount } from "../../teams/teamFormat";
import { useTeamResource } from "../../teams/useTeamResource";
import GroupChatAvatars from "./GroupChatAvatars";
import { groupChatSummaryTitle } from "./groupChatName";
import { groupChatPath, newGroupChatPath } from "./groupChatPaths";
import { formatUnreadBadge, groupChatPreview } from "./groupChatText";
// Les lignes reprennent le gabarit des conversations de la boîte de réception.
import "../Messages.css";
import "./GroupChats.css";

export interface GroupChatListProps {
  /** Écran Messages affiché, onglet Groupes sélectionné : sinon rien n'est lu. */
  active: boolean;
  myId: string;
  /** Messagerie ouverte depuis l'accueil : chaque lien garde « ?boite=accueil ». */
  fromHome: boolean;
}

/** Lien « Créer un groupe », en tête de liste ou dans l'état vide. */
function CreateGroupLink({
  fromHome,
  className,
}: {
  fromHome: boolean;
  className: string;
}) {
  return (
    <Link to={newGroupChatPath(fromHome, "groups")} className={className}>
      <IonIcon icon={addOutline} aria-hidden="true" />
      Créer un groupe
    </Link>
  );
}

/** Lignes fantômes pendant la première lecture, au gabarit des groupes. */
function GroupChatListSkeleton() {
  return (
    <div className="group-chat-skeleton" aria-busy="true">
      <span className="sq-visually-hidden" role="status">
        Chargement des groupes
      </span>
      {[0, 1, 2].map((row) => (
        <div key={row} className="group-chat-skeleton-row" aria-hidden="true">
          <div className="sq-skeleton group-chat-skeleton-avatar" />
          <div className="group-chat-skeleton-lines">
            <div className="sq-skeleton group-chat-skeleton-line is-title" />
            <div className="sq-skeleton group-chat-skeleton-line" />
          </div>
        </div>
      ))}
    </div>
  );
}

function GroupChatRow({
  group,
  myId,
  fromHome,
  now,
}: {
  group: GroupChatSummaryDto;
  myId: string;
  fromHome: boolean;
  now: Date;
}) {
  const { lastMessage, unreadCount } = group;

  return (
    <li>
      <Link
        to={groupChatPath(group.id, fromHome)}
        className={`message-thread${unreadCount > 0 ? " message-thread-unread" : ""}`}
      >
        <GroupChatAvatars members={group.members} />
        <span className="group-chat-thread-copy">
          <span className="group-chat-thread-heading">
            <strong className="group-chat-thread-name">
              {groupChatSummaryTitle(group)}
            </strong>{" "}
            <span className="group-chat-thread-count">
              {formatMemberCount(group.memberCount)}
            </span>
          </span>{" "}
          <span className="group-chat-thread-preview">
            {groupChatPreview(lastMessage, myId)}
          </span>
        </span>
        <span className="message-thread-meta">
          {lastMessage && (
            <time dateTime={lastMessage.createdAt}>
              {formatRelativeTime(lastMessage.createdAt, now)}
            </time>
          )}
          {unreadCount > 0 && (
            <>
              <span className="message-thread-badge" aria-hidden="true">
                {formatUnreadBadge(unreadCount)}
              </span>
              <span className="sq-visually-hidden">
                {unreadMessagesLabel(unreadCount)}
              </span>
            </>
          )}
        </span>
      </Link>
    </li>
  );
}

/** Relecture de secours de la liste pendant que l'onglet est affiché. */
const LIST_REFRESH_MS = 30_000;

/**
 * Onglet Groupes de l'écran Messages : mes groupes, du plus récemment actif au plus ancien
 * (l'ordre de l'API, sans pagination), et la création d'un groupe. La liste est relue à
 * l'activation de l'onglet, quand les non-lus changent, à chaque signal de groupe du flux
 * temps réel et à sa (re)connexion, au retour sur l'application et au retour du réseau, puis
 * toutes les 30 secondes tant que l'onglet est affiché, en secours. Une liste reçue reste
 * affichée pendant une relecture, même en échec.
 */
export default function GroupChatList({
  active,
  myId,
  fromHome,
}: GroupChatListProps) {
  const { unreadCount } = useMessageUnread();
  const load = useCallback(
    (signal: AbortSignal) => apiClient.getGroupChats(signal),
    [],
  );
  const { resource, reload } = useTeamResource(load, active, unreadCount);

  // Un groupe a changé, ma liste aussi (ajout, départ), ou le flux vient de (re)connecter.
  useMessageFeed((event) => {
    if (
      !document.hidden &&
      (event.type === "group" ||
        event.type === "groups" ||
        event.type === "connected")
    )
      reload();
  }, active);
  // Cible du focus après « Réessayer », dont le bouton disparaît pendant la relecture.
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) return;

    const refresh = () => {
      if (!document.hidden) reload();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    const timer = window.setInterval(refresh, LIST_REFRESH_MS);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [active, reload]);

  const retry = () => {
    reload();
    container.current?.focus();
  };

  const groups = resource.status === "ready" ? resource.data : null;
  const refreshFailed = resource.status === "ready" && resource.error !== null;
  const now = new Date();

  return (
    <div ref={container} tabIndex={-1} className="group-chat-panel">
      {groups?.length === 0 ? (
        <div className="message-inbox-state">
          <span className="message-inbox-empty-icon" aria-hidden="true">
            <IonIcon icon={peopleOutline} />
          </span>
          <h1>Aucun groupe</h1>
          <p>
            Un groupe réunit jusqu’à{" "}
            {formatMetricNumber(GROUP_CHAT_MAX_MEMBERS)} personnes : toi et tes
            amis réciproques, ceux que tu suis et qui te suivent. Pratique pour
            organiser des sorties à plusieurs.
          </p>
          <CreateGroupLink
            fromHome={fromHome}
            className="sq-button-primary group-chat-empty-action"
          />
        </div>
      ) : (
        <CreateGroupLink fromHome={fromHome} className="group-chat-new" />
      )}

      {(resource.status === "failed" || refreshFailed) && (
        <div className="group-chat-error">
          <p role="alert">
            {refreshFailed
              ? "Impossible d’actualiser les groupes."
              : "Impossible de charger les groupes."}
          </p>
          <button
            type="button"
            className="sq-button-secondary group-chat-retry"
            onClick={retry}
          >
            Réessayer
          </button>
        </div>
      )}

      {resource.status === "loading" && <GroupChatListSkeleton />}

      {groups && groups.length > 0 && (
        <ul className="message-inbox-list" aria-label="Groupes">
          {groups.map((group) => (
            <GroupChatRow
              key={group.id}
              group={group}
              myId={myId}
              fromHome={fromHome}
              now={now}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
