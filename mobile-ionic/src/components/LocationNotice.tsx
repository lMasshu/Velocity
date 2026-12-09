import { useEffect, useState } from "react";
import { IonAlert } from "@ionic/react";
import {
  LOCATION_NOTICE_EVENT,
  answerLocationNotice,
  hasPendingLocationNotice,
} from "../services/locationNotice";

const MESSAGE =
  "Velocity utilise votre position pendant une sortie pour tracer le parcours et calculer la distance, y compris écran éteint. " +
  "Elle sert aussi à afficher la carte et les défis autour de vous. " +
  "Vous pourrez retirer cette autorisation dans les réglages du téléphone. " +
  "Détails : Paramètres → Confidentialité → Politique de confidentialité.";

export default function LocationNotice() {
  const [open, setOpen] = useState(hasPendingLocationNotice);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(LOCATION_NOTICE_EVENT, show);
    return () => window.removeEventListener(LOCATION_NOTICE_EVENT, show);
  }, []);

  return (
    <IonAlert
      isOpen={open}
      header="Utilisation de votre position"
      message={MESSAGE}
      backdropDismiss={false}
      onDidDismiss={(event) => {
        setOpen(false);
        answerLocationNotice(event.detail.role === "confirm");
      }}
      buttons={[
        { text: "Pas maintenant", role: "cancel" },
        { text: "Continuer", role: "confirm" },
      ]}
    />
  );
}
