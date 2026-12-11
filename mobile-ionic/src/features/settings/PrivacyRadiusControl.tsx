import { useId, type ReactNode } from "react";
import {
  TRACK_MASK_METERS,
  type TrackMaskMeters,
} from "../../services/trackPrivacy";
import "./PrivacyRadiusControl.css";

const RADIUS_LABELS: Record<TrackMaskMeters, string> = {
  0: "Aucun",
  50: "50 m",
  100: "100 m",
  200: "200 m",
  500: "500 m",
  1000: "1 km",
};

export interface MaskRadiusOptionsProps {
  /** Distance affichée ; aucune option n'est cochée si elle ne fait pas partie de la liste. */
  value: number;
  onSelect: (value: TrackMaskMeters) => void;
  /** Identifiants des textes qui décrivent le choix, lus avec le groupe. */
  describedBy?: string;
  /** Aide et avertissements, sous les boutons. */
  children?: ReactNode;
}

/**
 * Distance masquée autour du départ et de l'arrivée : six boutons radio natifs (flèches du
 * clavier comprises) présentés en contrôle segmenté. Partagés par les Paramètres et la
 * fenêtre de publication d'un parcours (#210), chacun avec ses propres textes.
 */
export function MaskRadiusOptions({
  value,
  onSelect,
  describedBy,
  children,
}: MaskRadiusOptionsProps) {
  const name = useId();

  return (
    <fieldset className="sq-privacy-radius" aria-describedby={describedBy}>
      <legend className="sq-privacy-radius-legend">
        Masquer le départ et l'arrivée
      </legend>

      <div className="sq-privacy-radius-options">
        {TRACK_MASK_METERS.map((radius) => (
          <label key={radius} className="sq-privacy-radius-option">
            <input
              type="radio"
              className="sq-privacy-radius-input"
              name={name}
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

      {children}
    </fieldset>
  );
}

export interface PrivacyRadiusControlProps {
  /** Distance affichée ; aucune option n'est cochée si elle ne fait pas partie de la liste. */
  value: number;
  onSelect: (value: TrackMaskMeters) => void;
}

const HELP =
  "Tes abonnés ne voient pas le tracé autour de ton départ et de ton arrivée, même quand tu y repasses. La zone cachée est décalée pour que son centre ne désigne pas ton départ : elle couvre environ cette distance, entre la moitié et une fois et demie selon la direction. Tes totaux restent complets.";

const NO_MASK_WARNING =
  "Sans masquage, tes abonnés voient aussi ton départ et ton arrivée, souvent ton domicile.";

const SMALL_MASK_WARNING =
  "À 50 m, la zone cachée est petite : ton départ se devine à quelques dizaines de mètres près.";

/** Avertissement du rayon choisi : aucun masquage, ou une zone qui protège peu. */
function radiusWarning(value: number): string | null {
  if (value === 0) return NO_MASK_WARNING;
  if (value === 50) return SMALL_MASK_WARNING;
  return null;
}

/**
 * Paramètres › Confidentialité : distance masquée autour du départ et de l'arrivée des
 * sorties, pour les abonnés. Les boutons restent actifs pendant l'envoi pour garder le
 * focus : `useTrackPrivacy` sérialise les requêtes.
 */
export default function PrivacyRadiusControl({
  value,
  onSelect,
}: PrivacyRadiusControlProps) {
  const id = useId();
  const helpId = `${id}-aide`;
  const warningId = `${id}-alerte`;
  const warning = radiusWarning(value);

  return (
    <MaskRadiusOptions
      value={value}
      onSelect={onSelect}
      describedBy={warning ? `${helpId} ${warningId}` : helpId}
    >
      <p id={helpId} className="sq-privacy-radius-help">
        {HELP}
      </p>
      {warning && (
        // La clé rejoue le fondu d'apparition quand l'avertissement change.
        <p key={warning} id={warningId} className="sq-privacy-radius-warning">
          {warning}
        </p>
      )}
    </MaskRadiusOptions>
  );
}
