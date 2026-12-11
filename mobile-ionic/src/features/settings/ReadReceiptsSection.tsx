import { IonToggle } from "@ionic/react";
import { useState } from "react";
import { apiClient, type PlayerProfileDto } from "../../services/apiClient";
import "./AccountVisibilitySection.css";
import "./ReadReceiptsSection.css";

export interface ReadReceiptsSectionProps {
  player: PlayerProfileDto | null;
  /** Recharge le compte après le changement. */
  onChanged?: () => Promise<void> | void;
}

type SaveStatus =
  | { state: "idle" }
  | { state: "saving" }
  | { state: "done"; message: string }
  | { state: "error"; retry: boolean };

/**
 * Paramètres › Confidentialité : « Vu » des conversations (#222) et « en train d'écrire ».
 * Réciproque, comme sur Instagram : coupé, mes amis ne savent plus quand je lis leurs
 * messages ni quand j'écris, et je ne vois plus leur « Vu » ni quand ils écrivent. Le serveur
 * fige le « Vu » à chaque lecture : ce que je lis coupé ne s'affichera jamais comme vu.
 */
const ReadReceiptsSection: React.FC<ReadReceiptsSectionProps> = ({
  player,
  onChanged,
}) => {
  const saved = player?.readReceipts ?? true;
  // Choix affiché ; revient à la valeur enregistrée si l'envoi échoue.
  const [choice, setChoice] = useState(saved);
  const [status, setStatus] = useState<SaveStatus>({ state: "idle" });

  // Réglage changé depuis un autre appareil puis relu : l'interrupteur le suit, sauf pendant
  // un enregistrement, dont la réponse fait foi.
  const [syncedWith, setSyncedWith] = useState(saved);
  if (saved !== syncedWith && status.state !== "saving") {
    setSyncedWith(saved);
    setChoice(saved);
  }

  const save = async (next: boolean) => {
    setChoice(next);
    setStatus({ state: "saving" });
    let enabled: boolean;
    try {
      enabled = await apiClient.updateReadReceipts(next);
    } catch {
      setChoice(saved);
      setStatus({ state: "error", retry: next });
      return;
    }

    setChoice(enabled);
    setStatus({
      state: "done",
      message: enabled
        ? "Tes amis voient de nouveau quand tu lis leurs messages et quand tu écris."
        : "Tes amis ne voient plus quand tu lis leurs messages ni quand tu écris.",
    });
    try {
      await onChanged?.();
    } catch {
      // Le réglage est enregistré : l'échec de la relecture du compte ne doit pas l'annoncer
      // comme perdu. L'interrupteur montre déjà la valeur renvoyée par l'API.
    }
  };

  return (
    <section
      className="read-receipts-section"
      aria-labelledby="read-receipts-heading"
    >
      <div className="settings-section-heading">
        <h2 id="read-receipts-heading">Confirmations de lecture</h2>
        <p>
          Tes amis voient « Vu » sous leur dernier message quand tu l’as lu,
          sans l’heure, et savent quand tu leur écris. Si tu le coupes, tu ne
          vois plus quand tes amis ont lu tes messages ni quand ils écrivent, et
          eux non plus. Rien de ce qui est lu pendant ce temps, par toi ou par
          eux, ne s’affichera jamais comme vu.
        </p>
      </div>

      <IonToggle
        className="settings-theme-toggle"
        justify="space-between"
        checked={choice}
        disabled={!player || status.state === "saving"}
        onIonChange={(event) => {
          void save(event.detail.checked);
        }}
      >
        Afficher « Vu » dans les conversations
      </IonToggle>

      {status.state === "saving" && (
        <p className="account-visibility-status" role="status">
          Enregistrement…
        </p>
      )}
      {status.state === "done" && (
        <p className="account-visibility-status" role="status">
          {status.message}
        </p>
      )}
      {status.state === "error" && (
        <div className="account-visibility-status is-error" role="alert">
          <p>Réglage non enregistré. Vérifie ta connexion.</p>
          <button type="button" onClick={() => void save(status.retry)}>
            Réessayer
          </button>
        </div>
      )}
    </section>
  );
};

export default ReadReceiptsSection;
