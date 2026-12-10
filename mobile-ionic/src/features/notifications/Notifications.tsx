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
  checkmarkCircleOutline,
  checkmarkDoneOutline,
  flagOutline,
  flameOutline,
  notificationsOutline,
  peopleCircleOutline,
  personAddOutline,
  podiumOutline,
  ribbonOutline,
  shieldCheckmarkOutline,
  trophyOutline,
} from "ionicons/icons";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import "./Notifications.css";
import {
  AppNotification,
  NotificationType,
  useNotificationReadState,
} from "../../data/notificationReadState";
import { formatRelativeTime } from "../../services/relativeTime";
import { TEAM_DUELS_PATH, TEAMS_TAB_PATH } from "../../services/teamsDto";
import { REWARDS_PATH } from "../../services/rewardPaths";
import { useToasts } from "../../hooks/useToasts";
import ScrollRail from "../../components/ScrollRail";
import { duelOutline } from "../../components/customIcons";

type NotificationCategory = "all" | "raids" | "defis" | "succes" | "amis";

interface CategoryTab {
  id: NotificationCategory;
  label: string;
}

// Noms complets des deux sections de l'onglet Défis : le rail des filtres défile
// horizontalement, une forme courte (« Collectifs », « Du jour ») serait ambiguë.
const CATEGORY_TABS: CategoryTab[] = [
  { id: "all", label: "Tous" },
  { id: "raids", label: "Défis collectifs" },
  { id: "defis", label: "Défis du jour" },
  { id: "succes", label: "Succès" },
  { id: "amis", label: "Amis" },
];

const ICONS: Record<NotificationType, string> = {
  follow: personAddOutline,
  raid_started: flameOutline,
  raid_defeated: shieldCheckmarkOutline,
  quest_completed: flagOutline,
  achievement: trophyOutline,
  team_invitation: peopleCircleOutline,
  duel_received: duelOutline,
  duel_selected: checkmarkCircleOutline,
  duel_closed: podiumOutline,
  reward_unlocked: ribbonOutline,
};

/**
 * Catégorie (onglet de filtre) de chaque type de notification. Les équipes et les duels
 * rejoignent la catégorie sociale « Amis », sans onglet de plus.
 */
const CATEGORY_OF: Record<
  NotificationType,
  Exclude<NotificationCategory, "all">
> = {
  follow: "amis",
  raid_started: "raids",
  raid_defeated: "raids",
  quest_completed: "defis",
  achievement: "succes",
  team_invitation: "amis",
  duel_received: "amis",
  duel_selected: "amis",
  duel_closed: "amis",
  reward_unlocked: "succes",
};

/** Étiquette affichée sur la carte, au singulier. */
const TAG_OF: Record<NotificationType, string> = {
  follow: "Ami",
  raid_started: "Défi collectif",
  raid_defeated: "Défi collectif",
  quest_completed: "Défi du jour",
  achievement: "Succès",
  team_invitation: "Équipe",
  duel_received: "Duel",
  duel_selected: "Duel",
  duel_closed: "Duel",
  reward_unlocked: "Récompense",
};

/**
 * Page ouverte par un clic sur la carte, qui la marque aussi comme lue ; `null` : le clic
 * ne fait que la marquer. Les équipes et les duels se consultent dans l'onglet Équipes.
 */
const DESTINATION_OF: Record<NotificationType, string | null> = {
  follow: null,
  raid_started: null,
  raid_defeated: null,
  quest_completed: null,
  achievement: null,
  team_invitation: TEAMS_TAB_PATH,
  duel_received: TEAM_DUELS_PATH,
  duel_selected: TEAM_DUELS_PATH,
  duel_closed: TEAM_DUELS_PATH,
  reward_unlocked: REWARDS_PATH,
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
  const navigate = useNavigate();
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

  /** Clic ou Entrée sur une carte : la lire, puis ouvrir sa page s'il en a une. */
  const openNotification = (notification: AppNotification) => {
    markAsRead(notification.id);
    const destination = DESTINATION_OF[notification.type];
    if (destination) navigate(destination);
  };

  const markAllAsRead = () => {
    const undo = readAll();
    showToast({
      message: "Notifications marquées comme lues",
      action: { label: "Annuler", run: undo },
    });
  };

  const filteredNotifications = useMemo(() => {
    return notifications.filter(
      (n) => activeCategory === "all" || CATEGORY_OF[n.type] === activeCategory,
    );
  }, [notifications, activeCategory]);

  const unreadCountByCategory = useMemo(() => {
    const counts: Record<NotificationCategory, number> = {
      all: 0,
      raids: 0,
      defis: 0,
      succes: 0,
      amis: 0,
    };
    for (const n of notifications) {
      if (!n.read) {
        counts.all += 1;
        counts[CATEGORY_OF[n.type]] += 1;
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
                  ? "Aucune notification pour le moment. Les défis collectifs, défis du jour réussis, trophées, nouveaux abonnés, invitations d’équipe et duels s’afficheront ici."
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
                  role={DESTINATION_OF[notification.type] ? "link" : "button"}
                  tabIndex={0}
                  onClick={() => openNotification(notification)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openNotification(notification);
                    }
                  }}
                >
                  <div
                    className={`notif-icon-wrap type-${CATEGORY_OF[notification.type]}`}
                  >
                    <IonIcon icon={ICONS[notification.type]} />
                  </div>

                  <div className="notif-body">
                    <div className="notif-meta">
                      <span className="notif-tag">
                        {TAG_OF[notification.type]}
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
