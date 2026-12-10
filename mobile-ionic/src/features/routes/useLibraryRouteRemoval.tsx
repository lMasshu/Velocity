import { IonAlert } from "@ionic/react";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useToasts } from "../../hooks/useToasts";
import { ApiError, apiClient } from "../../services/apiClient";
import { announceLibraryRoutesChanged } from "../../services/libraryRoutes";

export interface LibraryRouteRemoval {
  /** Ouvre la confirmation de retrait du parcours. */
  confirmRemoval: (routeId: string) => void;
  removing: boolean;
  /** Confirmation à rendre dans le composant appelant. */
  alert: ReactNode;
}

/**
 * Retrait d'un parcours que j'ai publié (#203), depuis la sortie ou depuis sa fiche :
 * une confirmation, puis la liste et le détail de la sortie se relisent.
 */
export function useLibraryRouteRemoval(
  onRemoved?: () => void,
): LibraryRouteRemoval {
  const { showToast } = useToasts();
  const [target, setTarget] = useState<string>();
  const [removing, setRemoving] = useState(false);
  // Retrait confirmé, lancé une fois l'alerte fermée : la fiche peut se démonter juste
  // après (retour à la liste), et une alerte démontée avant ionAlertDidDismiss laisserait
  // ToastHost croire une surcouche ouverte, toasts cachés.
  const confirmed = useRef<string | undefined>(undefined);

  const finish = useCallback(
    (message: string) => {
      showToast({ message, tone: "success" });
      announceLibraryRoutesChanged();
      onRemoved?.();
    },
    [onRemoved, showToast],
  );

  const remove = async (routeId: string) => {
    setRemoving(true);
    try {
      await apiClient.removeLibraryRoute(routeId);
      finish("Parcours retiré de la bibliothèque.");
    } catch (reason) {
      // Déjà retiré depuis un autre appareil ou par l'administration : l'état affiché suit.
      if (reason instanceof ApiError && reason.status === 404) {
        finish("Ce parcours n’est plus dans la bibliothèque.");
      } else {
        showToast({
          message:
            "Impossible de retirer le parcours. Vérifiez votre connexion et réessayez.",
          tone: "error",
        });
      }
    } finally {
      setRemoving(false);
    }
  };

  const alert = (
    <IonAlert
      isOpen={target !== undefined}
      header="Retirer ce parcours de la bibliothèque ?"
      message="Les autres joueurs ne le verront plus. Votre sortie reste dans votre historique."
      onDidDismiss={() => {
        const routeId = confirmed.current;
        confirmed.current = undefined;
        setTarget(undefined);
        if (routeId) void remove(routeId);
      }}
      buttons={[
        { text: "Annuler", role: "cancel" },
        {
          text: "Retirer",
          role: "destructive",
          handler: () => {
            confirmed.current = target;
          },
        },
      ]}
    />
  );

  return { confirmRemoval: setTarget, removing, alert };
}
