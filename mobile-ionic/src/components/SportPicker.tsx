import { useRef } from "react";
import { SPORTS, type SportType } from "../services/activityStats";
import "./SportPicker.css";

export interface SportPickerProps {
  value: SportType;
  onChange: (sport: SportType) => void;
  disabled?: boolean;
}

/** Choix du sport avant de démarrer (groupe de boutons radio, flèches au clavier). */
export default function SportPicker({
  value,
  onChange,
  disabled = false,
}: SportPickerProps): React.JSX.Element {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const move = (index: number) => {
    const next = (index + SPORTS.length) % SPORTS.length;
    onChange(SPORTS[next].id);
    buttons.current[next]?.focus();
  };

  return (
    <div className="sq-sport-picker" role="radiogroup" aria-label="Sport">
      {SPORTS.map((sport, index) => {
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
            {sport.label}
          </button>
        );
      })}
    </div>
  );
}
