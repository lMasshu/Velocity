import { useRef } from "react";
import { IonIcon } from "@ionic/react";
import {
  bicycleOutline,
  fitnessOutline,
  snowOutline,
  trailSignOutline,
  trendingUpOutline,
  walkOutline,
  waterOutline,
} from "ionicons/icons";
import { SPORTS, type SportType } from "../services/activityStats";
import "./SportPicker.css";

const SPORT_ICONS: Record<SportType, string> = {
  run: fitnessOutline,
  trail: trendingUpOutline,
  bike: bicycleOutline,
  mtb: bicycleOutline,
  walk: walkOutline,
  hike: trailSignOutline,
  swim: waterOutline,
  "cross-country-ski": snowOutline,
};

export interface SportPickerProps {
  value: SportType;
  onChange: (sport: SportType) => void;
  disabled?: boolean;
  /** Sports proposés, tous par défaut. */
  options?: { id: SportType; label: string }[];
  /** « compact » : boutons en ligne (carte) ; « cards » : grandes cartes avec icône. */
  variant?: "compact" | "cards";
  /** Nom du groupe lu par les lecteurs d'écran, « Sport » par défaut. */
  label?: string;
}

/** Choix du sport avant de démarrer (groupe de boutons radio, flèches au clavier). */
export default function SportPicker({
  value,
  onChange,
  disabled = false,
  options = SPORTS,
  variant = "compact",
  label = "Sport",
}: SportPickerProps): React.JSX.Element {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const move = (index: number) => {
    const next = (index + options.length) % options.length;
    onChange(options[next].id);
    buttons.current[next]?.focus();
  };

  return (
    <div
      className={`sq-sport-picker${variant === "cards" ? " sq-sport-picker--cards" : ""}`}
      role="radiogroup"
      aria-label={label}
    >
      {options.map((sport, index) => {
        const checked = sport.id === value;
        return (
          <button
            key={sport.id}
            ref={(el) => {
              buttons.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={disabled}
            className={checked ? "is-active" : ""}
            onClick={() => onChange(sport.id)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault();
                move(index + 1);
              } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault();
                move(index - 1);
              }
            }}
          >
            {variant === "cards" && (
              <IonIcon
                icon={SPORT_ICONS[sport.id]}
                className="sq-sport-picker-icon"
                aria-hidden="true"
              />
            )}
            {variant === "cards" ? <span>{sport.label}</span> : sport.label}
          </button>
        );
      })}
    </div>
  );
}
