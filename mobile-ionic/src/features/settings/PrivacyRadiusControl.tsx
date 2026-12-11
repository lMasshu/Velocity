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
  /** Distances proposées, toutes par défaut. */
  options?: readonly TrackMaskMeters[];
  /** Choix indisponible, par exemple tant que le réglage du compte n'est pas lu. */
  disabled?: boolean;
  /** Aide et avertissements, sous les boutons. */
  children?: ReactNode;
}

/**
 * Distance masquée autour du départ et de l'arrivée : des boutons radio natifs (flèches du
 * clavier comprises) présentés en contrôle segmenté. Partagés par les Paramètres (six
 * distances) et la fenêtre de publication d'un parcours (« Aucun » ou la distance de la
 * carte, #213), chacun avec ses propres textes.
 */
export function MaskRadiusOptions({
  value,
  onSelect,
  describedBy,
  options = TRACK_MASK_METERS,
  disabled = false,
  children,
}: MaskRadiusOptionsProps) {
  const name = useId();

  return (
    <fieldset
      className="sq-privacy-radius"
      aria-describedby={describedBy}
      disabled={disabled}
    >
      <legend className="sq-privacy-radius-legend">
        Masquer le départ et l'arrivée
      </legend>

      <div className="sq-privacy-radius-options">
        {options.map((radius) => (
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
  /**
   * Carte montrée aux abonnés. Cachée, la distance ne vaut plus que pour la bibliothèque de
   * parcours : ni l'aide sur les abonnés ni leurs avertissements.
   */
  mapShown?: boolean;
  disabled?: boolean;
}

const HELP =
  "Tes abonnés ne voient pas le tracé autour de ton départ et de ton arrivée, même quand tu y repasses. La zone cachée est décalée pour que son centre ne désigne pas ton départ : elle couvre environ cette distance, entre la moitié et une fois et demie selon la direction. Tes totaux restent complets.";

const NO_MASK_WARNING =
  "Sans masquage, tes abonnés voient aussi ton départ et ton arrivée, souvent ton domicile.";

const SMALL_MASK_WARNING =
  "À 50 m, la zone cachée est petite : ton départ se devine à quelques dizaines de mètres près.";

/**
 * Bibliothèque de parcours (#213) : les parcours créés par mes sorties et ceux que je publie
 * masqués cachent cette distance, 200 m au moins.
 */
const LIBRARY_HELP_SHOWN =
  "Les parcours que tes sorties ajoutent à la bibliothèque, et ceux que tu y publies, cachent cette distance, 200 m au moins.";
const LIBRARY_HELP_HIDDEN =
  "Les parcours que tes sorties ajoutent à la bibliothèque, et ceux que tu y publies, cachent cette distance autour de ton départ et de ton arrivée, 200 m au moins.";

/**
 * Sous 200 m, la bibliothèque tire un autre disque que la carte des abonnés : le décalage de
 * la zone dépend de sa distance, et deux cercles retrouvés se croisent près du départ.
 */
const CROSSING_WARNING =
  "Tes parcours de la bibliothèque cachent 200 m, une autre zone que celle de tes abonnés : un abonné qui en reconnaît un pourrait croiser les deux zones et situer plus précisément ton départ. À 200 m ou plus, c’est la même zone.";

/** Avertissements du rayon montré aux abonnés : aucun masquage, ou une zone qui protège peu. */
function radiusWarnings(value: number): string[] {
  if (value === 0) return [NO_MASK_WARNING];
  if (value === 50) return [SMALL_MASK_WARNING, CROSSING_WARNING];
  if (value === 100) return [CROSSING_WARNING];
  return [];
}

/**
 * Paramètres › Confidentialité : distance masquée autour du départ et de l'arrivée des
 * sorties, pour les abonnés et la bibliothèque de parcours. Les boutons restent actifs
 * pendant l'envoi pour garder le focus : `useTrackPrivacy` sérialise les requêtes.
 */
export default function PrivacyRadiusControl({
  value,
  onSelect,
  mapShown = true,
  disabled = false,
}: PrivacyRadiusControlProps) {
  const id = useId();
  const helpId = `${id}-aide`;
  const libraryId = `${id}-bibliotheque`;
  const warnings = mapShown ? radiusWarnings(value) : [];
  const warningId = (index: number) => `${id}-alerte-${index}`;
  const describedBy = [
    ...(mapShown ? [helpId] : []),
    libraryId,
    ...warnings.map((_, index) => warningId(index)),
  ].join(" ");

  return (
    <MaskRadiusOptions
      value={value}
      onSelect={onSelect}
      describedBy={describedBy}
      disabled={disabled}
    >
      {mapShown && (
        <p id={helpId} className="sq-privacy-radius-help">
          {HELP}
        </p>
      )}
      <p id={libraryId} className="sq-privacy-radius-help">
        {mapShown ? LIBRARY_HELP_SHOWN : LIBRARY_HELP_HIDDEN}
      </p>
      {warnings.map((warning, index) => (
        // La clé rejoue le fondu d'apparition quand l'avertissement change.
        <p
          key={warning}
          id={warningId(index)}
          className="sq-privacy-radius-warning"
        >
          {warning}
        </p>
      ))}
    </MaskRadiusOptions>
  );
}
