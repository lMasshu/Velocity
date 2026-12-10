import { useId } from "react";
import {
  TRACK_MASK_METERS,
  type TrackMaskMeters,
} from "../../services/trackPrivacy";
import "./PrivacyRadiusControl.css";

export interface PrivacyRadiusControlProps {
  /** Distance affichée ; aucune option n'est cochée si elle ne fait pas partie de la liste. */
  value: number;
  onSelect: (value: TrackMaskMeters) => void;
}

const RADIUS_LABELS: Record<TrackMaskMeters, string> = {
  0: "Aucun",
  100: "100 m",
  200: "200 m",
  500: "500 m",
  1000: "1 km",
};

const HELP =
  "Tes abonnés ne voient pas le tracé à moins de cette distance de ton départ et de ton arrivée, même quand tu y repasses. La zone cachée est décalée : son centre ne désigne pas ton départ. Tes totaux restent complets.";

const NO_MASK_WARNING =
  "Sans masquage, tes abonnés voient aussi ton départ et ton arrivée, souvent ton domicile.";

/**
 * Distance masquée autour du départ et de l'arrivée des sorties, pour les abonnés : cinq
 * boutons radio natifs (flèches du clavier comprises) présentés en contrôle segmenté.
 * Ils restent actifs pendant l'envoi pour garder le focus : `useTrackPrivacy` sérialise
 * les requêtes.
 */
export default function PrivacyRadiusControl({
  value,
  onSelect,
}: PrivacyRadiusControlProps) {
  const id = useId();
  const helpId = `${id}-aide`;
  const warningId = `${id}-alerte`;
  const withoutMask = value === 0;

  return (
    <fieldset
      className="sq-privacy-radius"
      aria-describedby={withoutMask ? `${helpId} ${warningId}` : helpId}
    >
      <legend className="sq-privacy-radius-legend">
        Masquer le départ et l'arrivée
      </legend>

      <div className="sq-privacy-radius-options">
        {TRACK_MASK_METERS.map((radius) => (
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

      <p id={helpId} className="sq-privacy-radius-help">
        {HELP}
      </p>
      {withoutMask && (
        <p id={warningId} className="sq-privacy-radius-warning">
          {NO_MASK_WARNING}
        </p>
      )}
    </fieldset>
  );
}
