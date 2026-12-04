import { useId } from "react";
import type { PrivacySaveStatus } from "../hooks/usePrivacyRadius";
import {
  PRIVACY_RADII_METERS,
  type PrivacyRadiusMeters,
} from "../services/activitySeries";
import "./PrivacyRadiusControl.css";

export interface PrivacyRadiusControlProps {
  /** Rayon affiché ; aucune option n'est cochée s'il ne fait pas partie de la liste. */
  value: number;
  status: PrivacySaveStatus;
  onSelect: (value: PrivacyRadiusMeters) => void;
  /** Rend le réglage indisponible et dit pourquoi, sous la légende. */
  disabledReason?: string;
}

const RADIUS_LABELS: Record<PrivacyRadiusMeters, string> = {
  0: "Aucun",
  100: "100 m",
  200: "200 m",
  500: "500 m",
  1000: "1 km",
};

/** Texte de la zone de statut ; un échec s'annonce à part, comme une alerte. */
const STATUS_TEXT: Record<PrivacySaveStatus, string> = {
  idle: "",
  saving: "Enregistrement…",
  saved: "Réglage enregistré.",
  error: "",
};

/**
 * Masquage du départ et de l'arrivée d'une sortie pour ses abonnés : cinq boutons radio
 * natifs (flèches du clavier comprises) présentés en contrôle segmenté. Ils restent
 * actifs pendant l'envoi pour garder le focus : `usePrivacyRadius` sérialise les
 * requêtes.
 *
 * Pas encore affiché : il reviendra avec la carte des abonnés, quand le départ et
 * l'arrivée seront vraiment protégés (#120).
 */
export default function PrivacyRadiusControl({
  value,
  status,
  onSelect,
  disabledReason,
}: PrivacyRadiusControlProps) {
  const id = useId();
  const headingId = `${id}-titre`;
  const reasonId = `${id}-raison`;
  const helpId = `${id}-aide`;
  const isDisabled = Boolean(disabledReason);
  const describedBy = isDisabled ? `${reasonId} ${helpId}` : helpId;
  const statusText = STATUS_TEXT[status];

  return (
    <section
      className="sq-card sq-detail-section sq-privacy-radius"
      aria-labelledby={headingId}
    >
      <h2 id={headingId}>Confidentialité de la carte</h2>

      <fieldset
        className="sq-privacy-radius-fieldset"
        disabled={isDisabled}
        aria-describedby={describedBy}
      >
        <legend className="sq-privacy-radius-legend">
          Masquer le départ et l'arrivée
        </legend>
        {isDisabled && (
          <p id={reasonId} className="sq-privacy-radius-reason">
            {disabledReason}
          </p>
        )}

        <div className="sq-privacy-radius-options">
          {PRIVACY_RADII_METERS.map((radius) => (
            <label key={radius} className="sq-privacy-radius-option">
              <input
                type="radio"
                className="sq-privacy-radius-input"
                name={id}
                value={radius}
                checked={value === radius}
                onChange={() => onSelect(radius)}
              />
              <span className="sq-privacy-radius-text">
                {RADIUS_LABELS[radius]}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="sq-privacy-radius-footer">
        <p id={helpId} className="sq-privacy-radius-help">
          Tes abonnés voient ta sortie sans le début ni la fin du tracé dans ce
          rayon. Les statistiques restent complètes.
        </p>

        {/* Hauteur d'une ligne réservée : le statut apparaît sans rien décaler. */}
        <div className="sq-privacy-radius-feedback">
          {/* Toujours présente, pour que ses changements soient annoncés. */}
          <p
            className="sq-privacy-radius-status"
            role="status"
            aria-live="polite"
          >
            {statusText ? (
              // La clé rejoue le fondu d'apparition à chaque nouveau statut.
              <span
                key={status}
                className={`sq-privacy-radius-status-text is-${status}`}
              >
                {statusText}
              </span>
            ) : null}
          </p>
          {status === "error" && (
            <p className="sq-privacy-radius-error" role="alert">
              Le réglage n'a pas pu être enregistré. Réessaie.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
