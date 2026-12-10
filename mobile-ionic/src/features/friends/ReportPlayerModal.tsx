import { useId, useState } from "react";
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonModal,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import { apiClient } from "../../services/apiClient";
import {
  REPORT_MESSAGE_MAX_LENGTH,
  REPORT_REASONS,
  type ReportReason,
} from "../../services/reportReasons";
import "./ReportPlayerModal.css";

export interface ReportPlayerModalProps {
  isOpen: boolean;
  playerId: string;
  username: string;
  onClose: () => void;
  /** Signalement enregistré par l'API. */
  onReported: () => void;
}

/** Signaler un joueur : motif obligatoire, précisions libres (obligatoires pour « Autre »). */
export default function ReportPlayerModal({
  isOpen,
  playerId,
  username,
  onClose,
  onReported,
}: ReportPlayerModalProps) {
  const ids = useId();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const messageRequired = reason === "other";
  const canSend =
    reason !== null && (!messageRequired || message.trim().length > 0);

  const reset = () => {
    setReason(null);
    setMessage("");
    setError(null);
  };

  const send = async () => {
    if (!reason || !canSend) return;
    setSending(true);
    setError(null);
    try {
      await apiClient.reportPlayer(
        playerId,
        reason,
        message.trim() || undefined,
      );
      reset();
      onReported();
    } catch {
      setError("Signalement non envoyé. Vérifie ta connexion et réessaie.");
    } finally {
      setSending(false);
    }
  };

  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={() => {
        reset();
        onClose();
      }}
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle>Signaler {username}</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={onClose}>Annuler</IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="report-player-content">
        <form
          className="report-player-form"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <fieldset className="report-player-reasons">
            <legend>Pourquoi signales-tu ce joueur ?</legend>
            {REPORT_REASONS.map((option) => (
              <label key={option.id} className="report-player-reason">
                <input
                  type="radio"
                  name={`${ids}-motif`}
                  value={option.id}
                  checked={reason === option.id}
                  onChange={() => setReason(option.id)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </fieldset>

          <label className="report-player-message" htmlFor={`${ids}-message`}>
            {messageRequired ? "Précise le motif" : "Précisions (facultatif)"}
          </label>
          <textarea
            id={`${ids}-message`}
            value={message}
            maxLength={REPORT_MESSAGE_MAX_LENGTH}
            rows={5}
            required={messageRequired}
            placeholder="Décris ce qui s'est passé : messages, photo, sorties…"
            onChange={(event) => setMessage(event.target.value)}
          />
          <p className="report-player-count" aria-live="polite">
            {message.length} / {REPORT_MESSAGE_MAX_LENGTH}
          </p>

          {error && (
            <p className="report-player-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="sq-button-primary report-player-submit"
            disabled={!canSend || sending}
          >
            {sending ? "Envoi…" : "Envoyer le signalement"}
          </button>
          <p className="report-player-note">
            Le joueur ne sait pas qui l'a signalé. L'équipe examine chaque
            signalement.
          </p>
        </form>
      </IonContent>
    </IonModal>
  );
}
