import { useState } from "react";
import { IonActionSheet, IonAlert, IonButton, IonIcon } from "@ionic/react";
import { ellipsisVertical } from "ionicons/icons";
import { apiClient } from "../../services/apiClient";
import { useToasts } from "../../hooks/useToasts";
import ReportPlayerModal from "./ReportPlayerModal";

export interface PlayerSafetyMenuProps {
  playerId: string;
  username: string;
  /** Joueur bloqué : son profil n'est plus accessible, on quitte la page. */
  onBlocked: () => void;
}

/** Menu « ⋮ » du profil d'un joueur : le signaler ou le bloquer. */
export default function PlayerSafetyMenu({
  playerId,
  username,
  onBlocked,
}: PlayerSafetyMenuProps) {
  const { showToast } = useToasts();
  const [menuOpen, setMenuOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [askBlockAfterReport, setAskBlockAfterReport] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [blocking, setBlocking] = useState(false);

  const block = async () => {
    if (blocking) return;
    setBlocking(true);
    try {
      await apiClient.blockPlayer(playerId);
      showToast({
        message: `${username} est bloqué. Tu peux le débloquer dans les Paramètres.`,
        tone: "success",
      });
      onBlocked();
    } catch {
      showToast({
        message: `Impossible de bloquer ${username}. Réessaie.`,
        tone: "error",
      });
    } finally {
      setBlocking(false);
    }
  };

  return (
    <>
      <IonButton
        fill="clear"
        aria-label={`Plus d'options pour ${username}`}
        onClick={() => setMenuOpen(true)}
      >
        <IonIcon slot="icon-only" icon={ellipsisVertical} aria-hidden="true" />
      </IonButton>

      <IonActionSheet
        isOpen={menuOpen}
        header={username}
        onDidDismiss={() => setMenuOpen(false)}
        buttons={[
          { text: "Signaler", handler: () => setReportOpen(true) },
          {
            text: "Bloquer",
            role: "destructive",
            handler: () => setConfirmBlock(true),
          },
          { text: "Annuler", role: "cancel" },
        ]}
      />

      <ReportPlayerModal
        isOpen={reportOpen}
        playerId={playerId}
        username={username}
        onClose={() => setReportOpen(false)}
        onReported={() => {
          setReportOpen(false);
          setAskBlockAfterReport(true);
        }}
      />

      <IonAlert
        isOpen={askBlockAfterReport}
        header="Signalement envoyé"
        message={`Merci, l'équipe va l'examiner. Veux-tu aussi bloquer ${username} ?`}
        onDidDismiss={() => setAskBlockAfterReport(false)}
        buttons={[
          { text: "Non merci", role: "cancel" },
          { text: "Bloquer", role: "destructive", handler: () => void block() },
        ]}
      />

      <IonAlert
        isOpen={confirmBlock}
        header={`Bloquer ${username} ?`}
        message={`Vous ne vous suivrez plus. ${username} ne pourra plus voir ton profil ni te trouver dans la communauté, et tu ne le verras plus non plus. Tu pourras le débloquer dans les Paramètres.`}
        onDidDismiss={() => setConfirmBlock(false)}
        buttons={[
          { text: "Annuler", role: "cancel" },
          { text: "Bloquer", role: "destructive", handler: () => void block() },
        ]}
      />
    </>
  );
}
