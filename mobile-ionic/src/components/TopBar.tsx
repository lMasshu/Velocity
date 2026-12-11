import {
  IonBadge,
  IonButton,
  IonButtons,
  IonHeader,
  IonIcon,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import { notificationsOutline, settingsOutline } from "ionicons/icons";
import { useContext } from "react";
import { AuthContext } from "../auth/authContext";
import { useNotificationReadState } from "../data/notificationReadState";
import MessagesButton from "./MessagesButton";
import PlayerAvatar from "./PlayerAvatar";
import "./TopBar.css";

interface TopBarProps {
  title?: string;
  unreadCount?: number;
  /** Classe ajoutée à l'en-tête, pour le style propre à une page. */
  className?: string;
  /** Contenu propre à la page sous la barre de navigation (barre de recherche…). */
  children?: React.ReactNode;
}

const TopBar: React.FC<TopBarProps> = ({
  title,
  unreadCount,
  className,
  children,
}) => {
  const player = useContext(AuthContext)?.player;
  const { unreadCount: serverUnread } = useNotificationReadState();
  unreadCount ??= serverUnread;

  return (
    <IonHeader
      className={className ? `top-bar ${className}` : "top-bar"}
      translucent
    >
      <IonToolbar className="top-bar-navigation">
        <IonButtons slot="start">
          <MessagesButton />
          <IonButton
            routerLink="/parametres"
            routerDirection="forward"
            aria-label="Paramètres"
            className="top-bar-action-btn"
          >
            <IonIcon slot="icon-only" icon={settingsOutline} />
          </IonButton>
        </IonButtons>

        <IonTitle>
          {title ?? (
            <span className="top-bar-brand">
              <img
                src="/branding/velocity-icon.svg"
                alt=""
                width="24"
                height="24"
              />
              Velocity
            </span>
          )}
        </IonTitle>

        <IonButtons slot="end">
          <IonButton
            routerLink="/notifications"
            routerDirection="forward"
            aria-label="Notifications"
            className="top-bar-action-btn top-bar-notif-btn"
          >
            <IonIcon slot="icon-only" icon={notificationsOutline} />

            {unreadCount > 0 && (
              <IonBadge color="danger" className="top-bar-badge">
                {unreadCount > 9 ? "9+" : unreadCount}
              </IonBadge>
            )}
          </IonButton>

          {/* La connexion est obligatoire : la barre n'est affichée qu'à un joueur connecté. */}
          <IonButton
            routerLink="/profil"
            routerDirection="forward"
            aria-label="Mon Profil"
            className="top-bar-action-btn top-bar-profile-connected"
          >
            <PlayerAvatar
              username={player?.username ?? ""}
              avatarUrl={player?.avatarUrl}
              frame={player?.equippedFrame}
              className="top-bar-avatar"
            />
          </IonButton>
        </IonButtons>
      </IonToolbar>
      {children}
    </IonHeader>
  );
};

export default TopBar;
