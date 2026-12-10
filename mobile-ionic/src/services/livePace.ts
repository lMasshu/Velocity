import type { WorkoutStatus } from "../features/recording/useActiveWorkout";
import type { TrackedPosition } from "../hooks/useGeolocationTracker";

export type LivePaceState =
  "moving" | "stopped" | "weak" | "unavailable" | "paused" | "inactive";

export interface LivePaceResult {
  state: LivePaceState;
  paceMinPerKm: string;
}

/** Instantaneous pace only: missing or stale fixes never become an average. */
export function getLivePace(
  position: TrackedPosition | null,
  nowMs: number,
  status: WorkoutStatus,
): LivePaceResult {
  if (status !== "recording") {
    return {
      state: status === "paused" ? "paused" : "inactive",
      paceMinPerKm: "--:--",
    };
  }

  if (
    !position ||
    !Number.isFinite(position.timestamp) ||
    position.timestamp <= 0 ||
    position.timestamp > nowMs ||
    nowMs - position.timestamp >= 3000
  ) {
    return { state: "unavailable", paceMinPerKm: "--:--" };
  }

  const accuracy = position.accuracy;
  const reliableAccuracy =
    accuracy !== null &&
    Number.isFinite(accuracy) &&
    accuracy >= 0 &&
    accuracy <= 25;
  const speed = position.speed;
  const reliableSpeed = speed !== null && Number.isFinite(speed) && speed >= 0;

  if (!reliableAccuracy || !reliableSpeed) {
    return { state: "weak", paceMinPerKm: "--:--" };
  }

  if (speed === 0) {
    return { state: "stopped", paceMinPerKm: "--:--" };
  }

  const totalSeconds = Math.round(1000 / speed);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return {
    state: "moving",
    paceMinPerKm: `${minutes}:${String(seconds).padStart(2, "0")}`,
  };
}
