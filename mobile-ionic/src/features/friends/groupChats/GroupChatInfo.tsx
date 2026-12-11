import {
  IonButtons,
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
  useIonRouter,
} from "@ionic/react";
import { useCallback, useId, useMemo, useState } from "react";
import { useLocation, useMatch } from "react-router-dom";
import ErrorBoundary from "../../../components/ErrorBoundary";
import PageBackButton from "../../../components/PageBackButton";
import GroupChatAddFriends from "./GroupChatAddFriends";
import GroupChatAvatars from "./GroupChatAvatars";
import GroupChatLeave from "./GroupChatLeave";
import GroupChatMemberList from "./GroupChatMemberList";
import GroupChatRenameForm from "./GroupChatRenameForm";
import GroupChatUnavailable from "./GroupChatUnavailable";
import { groupChatDetailsTitle } from "./groupChatName";
import {
  GROUP_CHAT_INFO_ROUTE,
  groupChatPath,
  isFromHome,
  messagesPath,
} from "./groupChatPaths";
import {
  isGroupChatGone,
  otherGroupChatMembers,
  useGroupChatDetails,
} from "./useGroupChatDetails";
import { useValueWhileActive } from "./useValueWhileActive";
import { formatMemberCount } from "../../teams/teamFormat";
import {
  isGroupChatId,
  type GroupChatDetailsDto,
} from "../../../services/groupChatsDto";
import "./GroupChats.css";
import "./GroupChatDetails.css";
import "../Messages.css";

const creationDay = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** « 4 membres · créé le 6 décembre 2026 » : les membres que je vois, la date en heure locale. */
function groupFacts(details: GroupChatDetailsDto): string {
  const members = formatMemberCount(details.members.length);
  const createdAt = new Date(details.createdAt);
  return Number.isFinite(createdAt.getTime())
    ? `${members} · créé le ${creationDay.format(createdAt)}`
    : members;
}

/**
 * Infos d'un groupe (`/messages/groupes/:groupId/infos`) : nom (modifiable par tout membre),
 * membres que je vois avec un lien vers leur profil, ajout d'amis réciproques et départ.
 */
export default function GroupChatInfo() {
  const match = useMatch(GROUP_CHAT_INFO_ROUTE);
  const active = match !== null;
  const { search } = useLocation();
  const fromHome = useValueWhileActive(isFromHome(search), active);
  const groupId = useValueWhileActive(match?.params.groupId ?? null, active);

  // Un autre groupe repart d'un écran neuf : saisie, choix et erreurs compris.
  return (
    <GroupChatInfoPage
      key={groupId ?? ""}
      groupId={groupId}
      active={active}
      fromHome={fromHome}
    />
  );
}

function GroupChatInfoPage({
  groupId,
  active,
  fromHome,
}: {
  /** Identifiant tiré de l'adresse, encore à vérifier ; null tant que la page n'a pas été affichée. */
  groupId: string | null;
  active: boolean;
  fromHome: boolean;
}) {
  const router = useIonRouter();
  const titleId = useId();
  const validId = isGroupChatId(groupId) ? groupId : null;
  const [gone, setGone] = useState(false);
  const [shownActive, setShownActive] = useState(active);
  // Ionic garde la page montée : un groupe disparu (404) se relit au retour sur la page, le
  // joueur a pu y être réajouté depuis.
  if (shownActive !== active) {
    setShownActive(active);
    if (active) setGone(false);
  }
  const { resource, reload, setData } = useGroupChatDetails(
    validId,
    active && !gone,
  );
  const details = resource.status === "ready" ? resource.data : null;
  const detailsError = resource.status === "loading" ? null : resource.error;
  const unavailable =
    groupId !== null &&
    (validId === null || gone || isGroupChatGone(detailsError));
  const refreshFailed = resource.status === "ready" && resource.error !== null;
  const avatars = useMemo(() => otherGroupChatMembers(details), [details]);

  const markUnavailable = useCallback(() => setGone(true), []);

  const renamed = useCallback(
    (name: string) => {
      if (details) setData({ ...details, name });
    },
    [details, setData],
  );

  // Départ fait : la liste des groupes, relue à l'arrivée, remplace ces infos.
  const backToGroups = useCallback(
    () => router.push(messagesPath("groups", fromHome), "back", "replace"),
    [fromHome, router],
  );

  return (
    <>
      <IonHeader className="messages-header">
        <IonToolbar>
          <IonButtons slot="start">
            {validId && !unavailable ? (
              <PageBackButton
                to={groupChatPath(validId, fromHome)}
                accessibleLabel="Retour au groupe"
              />
            ) : (
              <PageBackButton
                to={messagesPath("groups", fromHome)}
                accessibleLabel="Retour aux groupes"
              />
            )}
          </IonButtons>
          <IonTitle>Infos du groupe</IonTitle>
        </IonToolbar>
      </IonHeader>

      <IonContent className="messages-content">
        <ErrorBoundary fallbackTitle="Impossible d’afficher les infos du groupe">
          {unavailable ? (
            <main className="message-inbox">
              <GroupChatUnavailable fromHome={fromHome} />
            </main>
          ) : validId && details ? (
            <main className="group-chat-info" aria-labelledby={titleId}>
              <div className="group-chat-identity">
                <GroupChatAvatars members={avatars} />
                <h1 id={titleId} className="group-chat-identity-name">
                  {groupChatDetailsTitle(details)}
                </h1>
                <p className="group-chat-identity-facts">
                  {groupFacts(details)}
                </p>
              </div>

              {refreshFailed && (
                <div className="group-chat-error">
                  <p role="alert">Impossible d’actualiser le groupe.</p>
                  <button
                    type="button"
                    className="sq-button-secondary group-chat-retry"
                    onClick={reload}
                  >
                    Réessayer
                  </button>
                </div>
              )}

              <GroupChatRenameForm
                groupId={validId}
                name={details.name}
                placeholder={groupChatDetailsTitle(details)}
                onRenamed={renamed}
                onUnavailable={markUnavailable}
              />

              <GroupChatMemberList
                groupId={validId}
                members={details.members}
                fromHome={fromHome}
              >
                <GroupChatAddFriends
                  groupId={validId}
                  members={details.members}
                  active={active}
                  onMembersChanged={reload}
                  onUnavailable={markUnavailable}
                />
              </GroupChatMemberList>

              <GroupChatLeave
                groupId={validId}
                name={groupChatDetailsTitle(details)}
                onLeft={backToGroups}
              />
            </main>
          ) : resource.status === "failed" ? (
            <div className="group-chat-loading">
              <div className="group-chat-error">
                <p role="alert">Impossible de charger le groupe.</p>
                <button
                  type="button"
                  className="sq-button-secondary group-chat-retry"
                  onClick={reload}
                >
                  Réessayer
                </button>
              </div>
            </div>
          ) : (
            validId && (
              <div className="group-chat-loading">
                <p role="status">Chargement du groupe…</p>
                <div
                  className="sq-skeleton sq-skeleton-heading"
                  aria-hidden="true"
                />
                <div
                  className="sq-skeleton sq-skeleton-card"
                  aria-hidden="true"
                />
              </div>
            )
          )}
        </ErrorBoundary>
      </IonContent>
    </>
  );
}
