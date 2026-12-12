import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import { chatbubblesOutline, createOutline } from "ionicons/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useMatch, useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/authContext";
import ErrorBoundary from "../../components/ErrorBoundary";
import PageBackButton from "../../components/PageBackButton";
import PlayerAvatar from "../../components/PlayerAvatar";
import GroupChatList from "./groupChats/GroupChatList";
import MessagesTabs from "./groupChats/MessagesTabs";
import {
  isFromHome,
  MESSAGES_PATH,
  messagesPath,
  messagesTabFromSearch,
  newGroupChatPath,
  privateConversationPath,
  type MessagesTab,
} from "./groupChats/groupChatPaths";
import { useUnreadByTab } from "./groupChats/useUnreadByTab";
import { useValueWhileActive } from "./groupChats/useValueWhileActive";
import { panelId, tabId } from "../../components/profileTabIds";
import { useMessageFeed } from "../../data/messageEvents";
import { useMessageUnread } from "../../data/messageUnread";
import { apiClient, type MessageInboxDto } from "../../services/apiClient";
import { formatRelativeTime } from "../../services/relativeTime";
import "./Messages.css";

/** Préfixe des identifiants qui relient les onglets à leurs panneaux. */
const TABS_PREFIX = "messages";

export default function Messages() {
  const { player } = useAuth();
  const active = Boolean(useMatch(MESSAGES_PATH));
  const navigate = useNavigate();
  const { search } = useLocation();
  const tab = useValueWhileActive(messagesTabFromSearch(search), active);
  // Messagerie ouverte depuis l'accueil ou le profil personnel (« ?boite=accueil »).
  const retourAccueil = useValueWhileActive(isFromHome(search), active);
  const conversationsActive = active && tab === "conversations";
  const unreadByTab = useUnreadByTab(active);
  const { unreadCount } = useMessageUnread();
  const [page, setPage] = useState<MessageInboxDto | null>(null);
  const [error, setError] = useState(false);
  const [paging, setPaging] = useState(false);
  const request = useRef<AbortController | null>(null);
  /** Un signal arrivé pendant une lecture la fait suivre d'une autre. */
  const refreshPending = useRef(false);

  /** Change d'onglet dans l'adresse, sans nouvelle entrée d'historique. */
  const selectTab = (next: MessagesTab) => {
    if (active && next !== tab) {
      navigate(messagesPath(next, retourAccueil), { replace: true });
    }
  };

  const load = useCallback(async (before?: string) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPaging(Boolean(before));
    setError(false);
    try {
      const incoming = await apiClient.getMessageInbox(
        before,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setPage((current) => {
        if (!before || !current) return incoming;
        const existing = new Set(
          current.conversations.map(({ peer }) => peer.id),
        );
        return {
          conversations: [
            ...current.conversations,
            ...incoming.conversations.filter(
              ({ peer }) => !existing.has(peer.id),
            ),
          ],
          nextCursor: incoming.nextCursor,
        };
      });
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPaging(false);
        if (refreshPending.current) {
          refreshPending.current = false;
          void load();
        }
      }
    }
  }, []);

  // Une conversation a changé, ou le flux vient de (re)connecter : la boîte est relue.
  useMessageFeed((event) => {
    if (event.type !== "conversation" && event.type !== "connected") return;
    if (document.hidden) return;
    if (request.current) refreshPending.current = true;
    else void load();
  }, conversationsActive);

  // Les conversations ne sont lues que sur leur onglet : l'onglet Groupes lit ses groupes.
  useEffect(() => {
    if (!conversationsActive) return;
    const refresh = () => {
      if (!document.hidden) void load();
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      request.current?.abort();
      request.current = null;
      refreshPending.current = false;
    };
  }, [conversationsActive, load, unreadCount]);

  const now = new Date();

  const panelProps = (id: MessagesTab) => ({
    role: "tabpanel",
    id: panelId(TABS_PREFIX, id),
    "aria-labelledby": tabId(TABS_PREFIX, id),
    tabIndex: 0,
    hidden: tab !== id,
    className: "messages-tab-panel",
  });

  return (
    <>
      <IonHeader className="messages-header">
        <IonToolbar>
          <IonButtons slot="start">
            <PageBackButton
              to={retourAccueil ? "/accueil" : "/amis"}
              accessibleLabel={
                retourAccueil ? "Retour à l’accueil" : "Retour aux amis"
              }
            />
          </IonButtons>
          <IonTitle>Messages</IonTitle>
          <IonButtons slot="end">
            {/* Comme sur Instagram : un ami ouvre la conversation, plusieurs forment un groupe. */}
            <IonButton
              routerLink={newGroupChatPath(retourAccueil, tab)}
              aria-label="Nouveau message"
              className="messages-create"
            >
              <IonIcon
                slot="icon-only"
                icon={createOutline}
                aria-hidden="true"
              />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent className="messages-content">
        <ErrorBoundary fallbackTitle="Impossible d’afficher la boîte de réception">
          <main className="message-inbox">
            <MessagesTabs
              activeTab={tab}
              onChange={selectTab}
              unread={unreadByTab}
              idPrefix={TABS_PREFIX}
            />

            <div {...panelProps("conversations")}>
              {error && (
                <div className="message-inbox-state">
                  <p role="alert">Impossible de charger les conversations.</p>
                  <button
                    type="button"
                    className="sq-button-primary"
                    onClick={() => void load()}
                  >
                    Réessayer
                  </button>
                </div>
              )}
              {!page && !error && (
                <div className="message-inbox-state">
                  <span className="sq-visually-hidden" role="status">
                    Chargement des conversations
                  </span>
                  <div
                    className="sq-skeleton sq-skeleton-heading"
                    aria-hidden="true"
                  />
                </div>
              )}
              {page && page.conversations.length === 0 && !error && (
                <div className="message-inbox-state">
                  <span className="message-inbox-empty-icon" aria-hidden="true">
                    <IonIcon icon={chatbubblesOutline} />
                  </span>
                  <h1>Aucune conversation</h1>
                  <p>Écris à un ami pour organiser votre prochaine sortie.</p>
                  <IonButton routerLink="/amis">Trouver un ami</IonButton>
                </div>
              )}
              {page && page.conversations.length > 0 && (
                <ul className="message-inbox-list" aria-label="Conversations">
                  {page.conversations.map(
                    ({ peer, lastMessage, unreadCount: unread }) => (
                      <li key={peer.id}>
                        <Link
                          to={privateConversationPath(peer.id, retourAccueil)}
                          className={`message-thread${unread > 0 ? " message-thread-unread" : ""}`}
                        >
                          <PlayerAvatar
                            username={peer.username}
                            avatarUrl={peer.avatarUrl}
                            frame={peer.equippedFrame}
                            className="message-thread-avatar"
                          />
                          <span className="message-thread-copy">
                            <strong>{peer.username}</strong>
                            <span>
                              {lastMessage.senderId === player?.id
                                ? "Toi · "
                                : ""}
                              {lastMessage.text}
                            </span>
                          </span>
                          <span className="message-thread-meta">
                            <time dateTime={lastMessage.createdAt}>
                              {formatRelativeTime(lastMessage.createdAt, now)}
                            </time>
                            {unread > 0 && (
                              <span
                                className="message-thread-badge"
                                aria-label={`${unread} ${unread === 1 ? "message non lu" : "messages non lus"}`}
                              >
                                {unread > 9 ? "9+" : unread}
                              </span>
                            )}
                          </span>
                        </Link>
                      </li>
                    ),
                  )}
                </ul>
              )}
              {page?.nextCursor && (
                <button
                  type="button"
                  className="sq-button-secondary"
                  disabled={paging}
                  onClick={() => void load(page.nextCursor ?? undefined)}
                >
                  Conversations précédentes
                </button>
              )}
            </div>

            <div {...panelProps("groups")}>
              <GroupChatList
                active={active && tab === "groups"}
                myId={player?.id ?? ""}
                fromHome={retourAccueil}
              />
            </div>
          </main>
        </ErrorBoundary>
      </IonContent>
    </>
  );
}
