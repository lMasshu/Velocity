import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonPage,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import { chatbubblesOutline, createOutline } from "ionicons/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useMatch, useSearchParams } from "react-router-dom";
import { useAuth } from "../../auth/authContext";
import ErrorBoundary from "../../components/ErrorBoundary";
import FriendsBackButton from "../../components/FriendsBackButton";
import PlayerAvatar from "../../components/PlayerAvatar";
import { useMessageUnread } from "../../data/messageUnread";
import { apiClient, type MessageInboxDto } from "../../services/apiClient";
import { formatRelativeTime } from "../../services/relativeTime";
import "./Messages.css";

export default function Messages() {
  const { player } = useAuth();
  const active = Boolean(useMatch("/messages"));
  const [params] = useSearchParams();
  const retourAccueil = params.get("boite") === "accueil";
  const { unreadCount } = useMessageUnread();
  const [page, setPage] = useState<MessageInboxDto | null>(null);
  const [error, setError] = useState(false);
  const [paging, setPaging] = useState(false);
  const request = useRef<AbortController | null>(null);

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
      }
    }
  }, []);

  useEffect(() => {
    if (!active) return;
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
    };
  }, [active, load, unreadCount]);

  const now = new Date();

  return (
    <IonPage>
      <IonHeader className="messages-header">
        <IonToolbar>
          <IonButtons slot="start">
            <FriendsBackButton
              to={retourAccueil ? "/accueil" : "/amis"}
              label={retourAccueil ? "Accueil" : "Amis"}
              accessibleLabel={
                retourAccueil ? "Retour à l’accueil" : "Retour aux amis"
              }
            />
          </IonButtons>
          <IonTitle>Messages</IonTitle>
          <IonButtons slot="end">
            <IonButton
              routerLink="/amis"
              aria-label="Nouvelle conversation"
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
            {error && (
              <div className="message-inbox-state">
                <p role="alert">Impossible de charger les conversations.</p>
                <IonButton fill="outline" onClick={() => void load()}>
                  Réessayer
                </IonButton>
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
                        to={`/amis/${encodeURIComponent(peer.id)}/messages${retourAccueil ? "?boite=accueil" : ""}`}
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
              <IonButton
                fill="outline"
                disabled={paging}
                onClick={() => void load(page.nextCursor ?? undefined)}
              >
                Conversations précédentes
              </IonButton>
            )}
          </main>
        </ErrorBoundary>
      </IonContent>
    </IonPage>
  );
}
