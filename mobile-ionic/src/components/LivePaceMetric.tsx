import type { LivePaceState } from "../services/livePace";
import { getLivePaceCaption } from "../services/livePacePresentation";
import { paceToSpeedKmh } from "../services/workoutSport";

interface LivePaceMetricProps {
  state: LivePaceState;
  paceMinPerKm: string;
  /** Vélo : vitesse en km/h plutôt qu'allure. */
  speed?: boolean;
}

/** Compact map readout, including why the live pace is unavailable. */
export default function LivePaceMetric({
  state,
  paceMinPerKm,
  speed = false,
}: LivePaceMetricProps): React.JSX.Element {
  const label = speed ? "Vitesse (km/h)" : "Rythme réel";
  return (
    <div className="live-metric-item" aria-label={label}>
      <span className="live-metric-val sq-tabular">
        {speed ? paceToSpeedKmh(paceMinPerKm) : paceMinPerKm}
      </span>
      <span className="live-metric-lbl">
        {state === "moving" || state === "inactive"
          ? label
          : getLivePaceCaption(state)}
      </span>
    </div>
  );
}
