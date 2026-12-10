import { useState } from "react";
import { apiClient, type PlayerProfileDto } from "../../services/apiClient";
import {
  isPracticedSport,
  PRACTICED_SPORTS,
  type PracticedSport,
} from "../../services/practicedSports";
import "./PracticedSportSection.css";

export interface PracticedSportSectionProps {
  player: PlayerProfileDto | null;
  /** Recharge le compte après le changement (pour l'afficher sur le profil). */
  onChanged?: () => Promise<void> | void;
}

type SaveStatus =
  | { state: "idle" }
  | { state: "saving" }
  | { state: "done"; message: string }
  | { state: "error"; message: string };

/** Paramètres : sport pratiqué, affiché sur le profil et visible des autres joueurs. */
const PracticedSportSection: React.FC<PracticedSportSectionProps> = ({
  player,
  onChanged,
}) => {
  const saved = player?.practicedSport ?? null;
  // Choix affiché ; revient à la valeur enregistrée si l'envoi échoue.
  const [choice, setChoice] = useState<PracticedSport | null>(saved);
  const [status, setStatus] = useState<SaveStatus>({ state: "idle" });
  const [lastFailed, setLastFailed] = useState<PracticedSport | null>(null);

  const save = async (next: PracticedSport | null) => {
    setChoice(next);
    setStatus({ state: "saving" });
    try {
      await apiClient.updatePracticedSport(next);
      await onChanged?.();
      setLastFailed(null);
      setStatus({
        state: "done",
        message: next ? "Sport pratiqué enregistré." : "Sport pratiqué retiré.",
      });
    } catch {
      setChoice(saved);
      setLastFailed(next);
      setStatus({
        state: "error",
        message: "Sport pratiqué non enregistré. Vérifie ta connexion.",
      });
    }
  };

  return (
    <section
      className="practiced-sport-section"
      aria-labelledby="practiced-sport-heading"
    >
      <div className="settings-section-heading">
        <h2 id="practiced-sport-heading">Sport pratiqué</h2>
        <p>Affiché sur ton profil et visible des autres joueurs.</p>
      </div>

      <label className="practiced-sport-field">
        <span>Mon sport</span>
        <select
          value={choice ?? ""}
          disabled={!player || status.state === "saving"}
          onChange={(event) => {
            const value = event.target.value;
            void save(isPracticedSport(value) ? value : null);
          }}
        >
          <option value="">Non renseigné</option>
          {PRACTICED_SPORTS.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>

      {status.state === "saving" && (
        <p className="practiced-sport-status" role="status">
          Enregistrement…
        </p>
      )}
      {status.state === "done" && (
        <p className="practiced-sport-status" role="status">
          {status.message}
        </p>
      )}
      {status.state === "error" && (
        <div className="practiced-sport-status is-error" role="alert">
          <p>{status.message}</p>
          <button type="button" onClick={() => void save(lastFailed)}>
            Réessayer
          </button>
        </div>
      )}
    </section>
  );
};

export default PracticedSportSection;
