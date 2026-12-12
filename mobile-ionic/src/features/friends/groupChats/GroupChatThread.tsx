import {
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import { informationCircleOutline } from "ionicons/icons";
import { lazy, Suspense, useCallback, useMemo, useState } from "react";
import { Link, useLocation, useMatch } from "react-router-dom";
import { useAuth } from "../../../auth/authContext";
import ErrorBoundary from "../../../components/ErrorBoundary";
import PageBackButton from "../../../components/PageBackButton";
import GroupChatUnavailable from "./GroupChatUnavailable";
import { groupChatDetailsTitle } from "./groupChatName";
import {
  GROUP_CHAT_ROUTE,
  groupChatInfoPath,
  isFromHome,
  messagesPath,
  NEW_GROUP_CHAT_ROUTE,
} from "./groupChatPaths";
import {
  isGroupChatGone,
  otherGroupChatMembers,
  useGroupChatDetails,
} from "./useGroupChatDetails";
import { useValueWhileActive } from "./useValueWhileActive";
import { formatMemberCount } from "../../teams/teamFormat";
import { isGroupChatId } from "../../../services/groupChatsDto";
import "./GroupChatDetails.css";
import "../Messages.css";

// Chargée à l'ouverture, comme la conversation 1 à 1 : les deux partagent le même code.
const GroupConversation = lazy(() => import("./GroupConversation"));

/**
 * Discussion d'un groupe (`/messages/groupes/:groupId`). L'en-tête donne le nom du groupe et
 * ses membres, avec l'accès aux infos ; la discussion n'est montée que sur la page affichée.
 */
export default function GroupChatThread() {
  const match = useMatch(GROUP_CHAT_ROUTE);
  // « /messages/groupes/nouveau » correspond aussi au motif : c'est la page de création.
  const routeGroupId =
    match && match.pathnameBase !== NEW_GROUP_CHAT_ROUTE
      ? (match.params.groupId ?? null)
      : null;
  const active = routeGroupId !== null;
  const { search } = useLocation();
  const fromHome = useValueWhileActive(isFromHome(search), active);
  const groupId = useValueWhileActive(routeGroupId, active);
  const { player } = useAuth();
  const myId = player?.id ?? "";

  return (
    <GroupChatThreadPage
      key={`${myId}:${groupId}`}
      groupId={groupId}
      myId={myId}
      active={active}
      fromHome={fromHome}
    />
  );
}

function GroupChatThreadPage({
  groupId,
  myId,
  active,
  fromHome,
}: {
  /** Identifiant tiré de l'adresse, encore à vérifier ; null tant que la page n'a pas été affichée. */
  groupId: string | null;
  myId: string;
  active: boolean;
  fromHome: boolean;
}) {
  const validId = isGroupChatId(groupId) ? groupId : null;
  const [conversationGone, setConversationGone] = useState(false);
  const [shownActive, setShownActive] = useState(active);
  // Ionic garde la page montée : une discussion fermée par un 404 se relit au retour sur la
  // page, le joueur a pu y être réajouté depuis.
  if (shownActive !== active) {
    setShownActive(active);
    if (active) setConversationGone(false);
  }
  // Dernier événement chargé : son arrivée relit le nom et les membres de l'en-tête.
  const [latestEventId, setLatestEventId] = useState<string | null>(null);
  const { resource } = useGroupChatDetails(
    validId,
    active && !conversationGone,
    latestEventId,
  );
  const details = resource.status === "ready" ? resource.data : null;
  const detailsError = resource.status === "loading" ? null : resource.error;
  const unavailable =
    groupId !== null &&
    (validId === null || conversationGone || isGroupChatGone(detailsError));
  // Avatars de l'état vide de la discussion.
  const members = useMemo(() => otherGroupChatMembers(details), [details]);
  const markUnavailable = useCallback(() => setConversationGone(true), []);

  return (
    <>
      <IonHeader className="messages-header">
        <IonToolbar>
          <IonButtons slot="start">
            <PageBackButton
              to={messagesPath("groups", fromHome)}
              accessibleLabel="Retour aux groupes"
            />
          </IonButtons>
          <IonTitle>
            {validId && details && !unavailable ? (
              <Link
                className="group-chat-header"
                to={groupChatInfoPath(validId, fromHome)}
                aria-label={`Infos du groupe ${groupChatDetailsTitle(details)}, ${formatMemberCount(details.members.length)}`}
              >
                <span className="group-chat-header-name">
                  {groupChatDetailsTitle(details)}
                </span>
                <span className="group-chat-header-count">
                  {formatMemberCount(details.members.length)}
                </span>
              </Link>
            ) : (
              "Groupe"
            )}
          </IonTitle>
          {validId && !unavailable && (
            <IonButtons slot="end">
              <Link
                className="group-chat-header-action"
                to={groupChatInfoPath(validId, fromHome)}
                aria-label="Infos du groupe"
              >
                <IonIcon icon={informationCircleOutline} aria-hidden="true" />
              </Link>
            </IonButtons>
          )}
        </IonToolbar>
      </IonHeader>

      <IonContent className="messages-content" scrollY={unavailable}>
        <ErrorBoundary fallbackTitle="Impossible d’afficher la discussion">
          {unavailable ? (
            <main className="message-inbox">
              <GroupChatUnavailable fromHome={fromHome} />
            </main>
          ) : (
            validId &&
            active && (
              <Suspense
                fallback={
                  <div className="group-chat-loading">
                    <p role="status">Chargement de la discussion…</p>
                    <div
                      className="sq-skeleton sq-skeleton-heading"
                      aria-hidden="true"
                    />
                  </div>
                }
              >
                <GroupConversation
                  key={validId}
                  groupId={validId}
                  myId={myId}
                  members={members}
                  onUnavailable={markUnavailable}
                  onLatestEvent={setLatestEventId}
                />
              </Suspense>
            )
          )}
        </ErrorBoundary>
      </IonContent>
    </>
  );
}
