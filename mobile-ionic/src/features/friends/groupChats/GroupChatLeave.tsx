import { IonAlert, IonIcon } from "@ionic/react";
import { exitOutline } from "ionicons/icons";
import { useRef, useState } from "react";
import { apiClient } from "../../../services/apiClient";
import {
  groupChatErrorMessage,
  type GroupChatErrorTexts,
} from "./groupChatErrors";
import { quoted } from "./groupChatText";
import { isGroupChatGone } from "./useGroupChatDetails";
import "./GroupChats.css";
import "./GroupChatDetails.css";

/** Le seul `400` du départ vise un identifiant mal formé, que la page écarte avant. */
const LEAVE_ERRORS: GroupChatErrorTexts = {
  invalid: "Impossible de quitter le groupe. Réessaie.",
  fallback: "Impossible de quitter le groupe. Réessaie.",
};

/**
 * Conséquences annoncées avant le départ. Un membre masqué (blocage, compte sanctionné) compte
 * aussi : le lecteur qui ne voit plus personne n'est pas forcément le dernier.
 */
function leaveWarning(name: string): string {
  return `Tu n’auras plus accès à l’historique de ${quoted(name)}, même si un membre t’ajoute à nouveau. Si tu es le dernier membre, le groupe disparaît avec tous ses messages.`;
}

export interface GroupChatLeaveProps {
  groupId: string;
  /** Nom actuel, cité dans la confirmation. */
  name: string;
  /** Départ fait, ou déjà fait ailleurs (`404`) : la page ramène à la liste des groupes. */
  onLeft: () => void;
}

/** « Quitter le groupe », après une confirmation qui en donne les conséquences. */
export default function GroupChatLeave({
  groupId,
  name,
  onLeft,
}: GroupChatLeaveProps) {
  const [confirming, setConfirming] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Garde contre un second départ avant le rendu suivant.
  const submitting = useRef(false);

  const leave = async () => {
    if (submitting.current) return;

    submitting.current = true;
    setLeaving(true);
    setError(null);
    try {
      await apiClient.leaveGroupChat(groupId);
      onLeft();
    } catch (failure) {
      // Départ déjà fait (autre appareil, réessai) ou groupe supprimé : même issue.
      if (isGroupChatGone(failure)) {
        onLeft();
        return;
      }
      setError(groupChatErrorMessage(failure, LEAVE_ERRORS));
    } finally {
      submitting.current = false;
      setLeaving(false);
    }
  };

  return (
    <div className="group-chat-leave">
      <button
        type="button"
        className="group-chat-danger-button"
        aria-disabled={leaving}
        onClick={() => {
          if (!leaving) setConfirming(true);
        }}
      >
        <IonIcon icon={exitOutline} aria-hidden="true" />
        {leaving ? "Départ…" : "Quitter le groupe"}
      </button>
      {error && (
        <p className="group-chat-error" role="alert">
          {error}
        </p>
      )}

      <IonAlert
        isOpen={confirming}
        header="Quitter le groupe ?"
        message={leaveWarning(name)}
        buttons={[
          { text: "Annuler", role: "cancel" },
          { text: "Quitter", role: "confirm" },
        ]}
        onDidDismiss={(event) => {
          setConfirming(false);
          if (event.detail.role === "confirm") void leave();
        }}
      />
    </div>
  );
}
