import type { ActivityRecording } from "../data/activityRecording";

/** En dessous, la moyenne est trop instable pour être affichée. */
export const AVERAGE_PACE_MIN_METERS = 25;

/**
 * Allure moyenne de la sortie (« m:ss » min/km), « --:-- » sous 25 m.
 *
 * Le temps actif (pauses exclues) est arrêté au dernier point compté dans la
 * distance, pas à l'horloge : sinon, entre deux points, le temps avance seul et
 * la moyenne oscille en dents de scie au lieu de se stabiliser.
 */
export function averagePaceMinPerKm(
  recording: ActivityRecording,
  distanceMeters: number,
): string {
  if (
    !Number.isFinite(distanceMeters) ||
    distanceMeters < AVERAGE_PACE_MIN_METERS
  ) {
    return "--:--";
  }
  const lastIndex = recording.segments.at(-1)?.sampleIndices.at(-1);
  const lastPoint =
    lastIndex === undefined ? undefined : recording.samples[lastIndex];
  if (!lastPoint) return "--:--";
  const activeMs = activeDurationUntil(recording, lastPoint.timestampMs);
  if (activeMs <= 0) return "--:--";
  const totalSeconds = Math.round(activeMs / distanceMeters);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Temps passé en enregistrement (hors pauses) entre le départ et `untilMs`. */
function activeDurationUntil(
  recording: ActivityRecording,
  untilMs: number,
): number {
  const { events } = recording;
  let activeMs = 0;
  for (let i = 0; i < events.length; i += 1) {
    const { type, timestampMs: from } = events[i];
    if (type !== "start" && type !== "resume") continue;
    const to = Math.min(events[i + 1]?.timestampMs ?? untilMs, untilMs);
    if (to > from) activeMs += to - from;
  }
  return activeMs;
}
