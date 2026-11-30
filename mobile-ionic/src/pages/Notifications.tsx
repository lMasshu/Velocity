import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonPage,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import {
  checkmarkDoneOutline,
  flameOutline,
  heartOutline,
  notificationsOutline,
  personAddOutline,
  trophyOutline,
} from "ionicons/icons";
import { useEffect, useMemo, useState } from "react";
import "./Notifications.css";
import {
  AppNotification,
  NotificationType,
  useNotificationReadState,
} from "../data/notificationReadState";
import { formatRelativeTime } from "../services/relativeTime";
import { useToasts } from "../hooks/useToasts";
import ScrollRail from "../components/ScrollRail";
import TodoPlaceholder from "../components/TodoPlaceholder";

type NotificationCategory = "all" | "raids" | "succes" | "amis";

interface CategoryTab {
  id: NotificationCategory;
  label: string;
}

const CATEGORY_TABS: CategoryTab[] = [
  { id: "all", label: "Tous" },
  { id: "raids", label: "Raids" },
  { id: "succes", label: "Succès" },
  { id: "amis", label: "Amis" },
];

const ICONS: Record<NotificationType, string> = {
  follow: personAddOutline,
  kudos: heartOutline,
  raid: flameOutline,
  level: trophyOutline,
};

const CATEGORY_LABELS: Record<NotificationType, string> = {
  raid: "Raid",
  level: "Succès",
  follow: "Ami",
  kudos: "Félicitations",
};

const Notifications: React.FC = () => {
  const {
    notifications,
    loaded,
    read: markAsRead,
    readAll,
    refresh,
    followBack,
  } = useNotificationReadState();
  const { showToast } = useToasts();
  const [activeCategory, setActiveCategory] =
    useState<NotificationCategory>("all");
  /** Auteurs en cours de suivi en retour : bouton désactivé le temps de la requête. */
  const [following, setFollowing] = useState<Set<string>>(new Set());

  // Toujours à jour en ouvrant la page, sans attendre la vérification périodique.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleFollowBack = async (notification: AppNotification) => {
    const actor = notification.actor;
    if (!actor) return;
    markAsRead(notification.id);
    setFollowing((current) => new Set(current).add(actor.id));
    try {
      await followBack(actor.id);
      showToast({ message: `Tu suis maintenant ${actor.username}.` });
    } catch {
      showToast({ message: `Impossible de suivre ${actor.username}.` });
    } finally {
      setFollowing((current) => {
        const next = new Set(current);
        next.delete(actor.id);
        return next;
      });
    }
  };

  const markAllAsRead = () => {
    const undo = readAll();
    showToast({
      message: "Notifications marquées comme lues",
      action: { label: "Annuler", run: undo },
    });
  };

  const matchesCategory = (
    notification: AppNotification,
    category: NotificationCategory,
  ) => {
    switch (category) {
      case "raids":
        return notification.type === "raid";
      case "succes":
        return notification.type === "level";
      case "amis":
        return notification.type === "follow" || notification.type === "kudos";
      case "all":
      default:
        return true;
    }
  };

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => matchesCategory(n, activeCategory));
  }, [notifications, activeCategory]);

  const unreadCountByCategory = useMemo(() => {
    const counts: Record<NotificationCategory, number> = {
      all: 0,
      raids: 0,
      succes: 0,
      amis: 0,
    };
    for (const n of notifications) {
      if (!n.read) {
        counts.all += 1;
        if (n.type === "raid") counts.raids += 1;
        if (n.type === "level") counts.succes += 1;
        if (n.type === "follow" || n.type === "kudos") counts.amis += 1;
      }
    }
    return counts;
  }, [notifications]);

  const hasUnread = notifications.some((notification) => !notification.read);

  return (
    <IonPage>
      <IonHeader className="top-bar" translucent>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/accueil" text="" />
          </IonButtons>

          <IonTitle>Notifications</IonTitle>

          <IonButtons slot="end">
            <IonButton
              onClick={markAllAsRead}
              disabled={!hasUnread}
              className="notif-read-all-btn"
            >
              <IonIcon slot="start" icon={checkmarkDoneOutline} />
              Tout lire
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent className="notif-page-content">
        <main className="notif-container">
          {/* Onglets de filtrage par catégorie */}
          <ScrollRail
            className="notif-filters"
            role="tablist"
            aria-label="Filtres des notifications"
          >
            {CATEGORY_TABS.map((tab) => {
              const unreadCount = unreadCountByCategory[tab.id];
              const isActive = activeCategory === tab.id;

              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`notif-filter-chip ${isActive ? "is-active" : ""}`}
                  onClick={() => setActiveCategory(tab.id)}
                >
                  <span>{tab.label}</span>
                  {unreadCount > 0 && (
                    <span className="notif-filter-badge">{unreadCount}</span>
                  )}
                </button>
              );
            })}
          </ScrollRail>

          {/* Seuls les suivis (« X a commencé à te suivre ») produisent des notifications pour
              l'instant. Les autres types (défis, succès, raids, félicitations) restent à brancher :
              table notifications (CHECK sur type), API /api/notifications et toAppNotification. */}
          <TodoPlaceholder>
            TODO : vérifier / mettre en place les notifications des défis,
            succès, raids et félicitations (seules celles des amis fonctionnent)
          </TodoPlaceholder>

          {/* Liste des notifications */}
          {!loaded ? (
            <p className="notif-loading" role="status">
              Chargement des notifications…
            </p>
          ) : filteredNotifications.length === 0 ? (
            <div className="sq-card notif-empty-card">
              <div className="notif-empty-icon-wrap">
                <IonIcon icon={notificationsOutline} />
              </div>
              <p className="notif-empty">
                {activeCategory === "all"
                  ? "Aucune notification pour le moment. Quand quelqu'un te suivra, tu le verras ici."
                  : `Aucune notification dans la catégorie « ${
                      CATEGORY_TABS.find((t) => t.id === activeCategory)?.label
                    } ».`}
              </p>
            </div>
          ) : (
            <div className="notif-list" role="list">
              {filteredNotifications.map((notification) => (
                <article
                  key={notification.id}
                  className={`notif-card ${
                    notification.read ? "is-read" : "is-unread notif-unread"
                  }`}
                  role="button"
                  tabIndex={0}
                  onClick={() => markAsRead(notification.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      markAsRead(notification.id);
                    }
                  }}
                >
                  <div className={`notif-icon-wrap type-${notification.type}`}>
                    <IonIcon icon={ICONS[notification.type]} />
                  </div>

                  <div className="notif-body">
                    <div className="notif-meta">
                      <span className="notif-tag">
                        {CATEGORY_LABELS[notification.type]}
                      </span>
                      <time
                        className="notif-time"
                        dateTime={notification.createdAt}
                      >
                        {formatRelativeTime(notification.createdAt, new Date())}
                      </time>
                    </div>
                    <p className="notif-message">{notification.message}</p>
                    {notification.type === "follow" &&
                      notification.actor &&
                      (notification.followingBack ? (
                        <span className="notif-mutual">Vous vous suivez</span>
                      ) : (
                        <button
                          type="button"
                          className="notif-follow-back"
                          disabled={following.has(notification.actor.id)}
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleFollowBack(notification);
                          }}
                          onKeyDown={(event) => event.stopPropagation()}
                        >
                          Suivre en retour
                        </button>
                      ))}
                  </div>

                  {!notification.read ? (
                    <span
                      className="notif-dot"
                      aria-label="Notification non lue"
                    />
                  ) : (
                    <span
                      className="notif-read-indicator sq-change"
                      aria-label="Notification lue"
                    >
                      ✓
                    </span>
                  )}
                </article>
              ))}
            </div>
          )}
        </main>
      </IonContent>
    </IonPage>
  );
};

export default Notifications;
