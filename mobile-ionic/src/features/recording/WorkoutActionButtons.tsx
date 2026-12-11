import type { WorkoutStatus } from "./useActiveWorkout";

/**
 * Boutons de pilotage de la sortie, communs à l'écran Statistiques et au HUD de
 * la carte : « Démarrer » avant le départ, puis « Pause »/« Reprendre » et « Terminer ».
 */
export default function WorkoutActionButtons({
  status,
  buttonClassName,
  startLabel,
  startDisabled,
  onStart,
  onPause,
  onResume,
  onFinish,
}: {
  status: WorkoutStatus;
  /** Classe propre à l'emplacement (`sq-workout-action-btn` ou `live-action-btn`). */
  buttonClassName: string;
  startLabel: string;
  startDisabled: boolean;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onFinish: () => void;
}): React.JSX.Element {
  if (status === "idle") {
    return (
      <button
        type="button"
        className={`sq-button-primary ${buttonClassName}`}
        onClick={onStart}
        disabled={startDisabled}
        style={{ flex: 1 }}
      >
        {startLabel}
      </button>
    );
  }
  return (
    <>
      <button
        type="button"
        className={`sq-button-secondary ${buttonClassName}`}
        onClick={status === "paused" ? onResume : () => onPause()}
      >
        {status === "paused" ? "Reprendre" : "Pause"}
      </button>
      <button
        type="button"
        className={`sq-button-primary ${buttonClassName}`}
        onClick={onFinish}
      >
        Terminer
      </button>
    </>
  );
}
