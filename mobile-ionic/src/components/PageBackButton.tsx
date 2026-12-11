import { IonIcon, IonRippleEffect, useIonRouter } from "@ionic/react";
import { arrowBackSharp } from "ionicons/icons";
import "./TopBar.css";

type Destination =
  { to: string; onBack?: never } | { onBack: () => void; to?: never };

/**
 * Flèche de retour du coin des pages, identique à celle des Paramètres (`IonBackButton`
 * sans texte, en mode md) : même icône, même cercle de 48 px, même effet au toucher.
 * Un vrai `<button>` hors du shadow DOM, pour garder sa destination explicite (`to`,
 * remplacée dans l'historique) et son nom accessible, que les tests retrouvent.
 */
export default function PageBackButton({
  accessibleLabel,
  to,
  onBack,
}: { accessibleLabel: string } & Destination) {
  const router = useIonRouter();

  return (
    <button
      type="button"
      className="page-back-button ion-activatable"
      aria-label={accessibleLabel}
      onClick={() => (onBack ? onBack() : router.push(to, "back", "replace"))}
    >
      <IonIcon icon={arrowBackSharp} aria-hidden="true" />
      <IonRippleEffect type="unbounded" />
    </button>
  );
}
