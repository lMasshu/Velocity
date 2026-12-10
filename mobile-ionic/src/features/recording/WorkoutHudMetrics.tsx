import LivePaceMetric from "../../components/LivePaceMetric";
import RollingNumber from "../../components/RollingNumber";
import { formatDuration, formatLiveKilometers } from "./liveWorkoutFormat";
import type { ActiveWorkoutMetrics } from "./useActiveWorkout";

/** Allure (ou vitesse), distance et chrono affichés dans le HUD de la carte. */
export default function WorkoutHudMetrics({
  metrics,
  speedDisplay,
}: {
  metrics: ActiveWorkoutMetrics;
  speedDisplay: boolean;
}): React.JSX.Element {
  return (
    <>
      <LivePaceMetric
        state={metrics.paceState}
        paceMinPerKm={metrics.paceMinPerKm}
        speed={speedDisplay}
      />

      <div className="live-metric-item">
        <span className="live-metric-val sq-tabular">
          <RollingNumber
            text={
              metrics.status !== "idle"
                ? formatLiveKilometers(metrics.distanceKm)
                : "0,00"
            }
            direction="up"
          />{" "}
          km
        </span>
        <span className="live-metric-lbl">Distance</span>
      </div>

      <div className="live-metric-item">
        <span className="live-metric-val sq-tabular">
          <RollingNumber
            text={
              metrics.status !== "idle"
                ? formatDuration(metrics.elapsedSeconds)
                : "00:00"
            }
            direction="up"
          />
        </span>
        <span className="live-metric-lbl">Temps</span>
      </div>
    </>
  );
}
