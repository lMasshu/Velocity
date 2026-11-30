import { IonBadge, IonButton, IonIcon } from "@ionic/react";
import { chatbubblesOutline } from "ionicons/icons";
import { unreadMessagesLabel, useMessageUnread } from "../data/messageUnread";
import "./TopBar.css";

export default function MessagesButton() {
  const { unreadCount } = useMessageUnread();

  return (
    <IonButton
      routerLink="/messages"
      routerDirection="forward"
      aria-label={
        unreadCount > 0
          ? `Messages, ${unreadMessagesLabel(unreadCount)}`
          : "Messages"
      }
      className="top-bar-action-btn messages-shortcut"
    >
      <IonIcon slot="icon-only" icon={chatbubblesOutline} aria-hidden="true" />
      {unreadCount > 0 && (
        <IonBadge className="top-bar-badge" aria-hidden="true">
          {unreadCount > 9 ? "9+" : unreadCount}
        </IonBadge>
      )}
    </IonButton>
  );
}
