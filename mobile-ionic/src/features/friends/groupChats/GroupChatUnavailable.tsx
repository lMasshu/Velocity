import { IonIcon, useIonRouter } from "@ionic/react";
import { chatbubblesOutline } from "ionicons/icons";
import { messagesPath } from "./groupChatPaths";
import "../Messages.css";
import "./GroupChats.css";
import "./GroupChatDetails.css";

/**
 * Discussion disparue (`404` « Discussion introuvable. ») ou adresse mal formée : départ
 * depuis un autre appareil, groupe supprimé au départ de son dernier membre, ou groupe dont
 * je ne fais pas partie. L'écran le dit et ramène à la liste des groupes, relue à l'arrivée.
 */
export default function GroupChatUnavailable({
  fromHome,
}: {
  /** Messagerie ouverte depuis l'accueil : le retour garde « ?boite=accueil ». */
  fromHome: boolean;
}) {
  const router = useIonRouter();

  return (
    <div className="message-inbox-state group-chat-unavailable">
      <span className="message-inbox-empty-icon" aria-hidden="true">
        <IonIcon icon={chatbubblesOutline} />
      </span>
      <h1>Discussion introuvable</h1>
      <p role="alert">Ce groupe n’existe plus, ou tu n’en fais plus partie.</p>
      <button
        type="button"
        className="sq-button-primary group-chat-empty-action"
        onClick={() =>
          router.push(messagesPath("groups", fromHome), "back", "replace")
        }
      >
        Voir mes groupes
      </button>
    </div>
  );
}
