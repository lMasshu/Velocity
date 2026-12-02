import type { ActivityDto } from "./apiClient";
import type {
  ActivityRecording,
  RecordedSample,
  TrackSegment,
} from "../data/activityRecording";
import { haversineMeters, type LngLat } from "./geo";

type Sample = Pick<
  RecordedSample,
  "latitude" | "longitude" | "timestampMs" | "source"
> &
  Partial<Pick<RecordedSample, "altitudeMeters" | "speedMetersPerSecond">>;
type Recording = Pick<
  ActivityRecording,
  "elapsedDurationMs" | "activeDurationMs"
> & {
  samples: Sample[];
  segments: Pick<TrackSegment, "sampleIndices">[];
};
export type ActivityDetailData = Pick<
  ActivityDto,
  | "id"
  | "playerId"
  | "activityType"
  | "startedAt"
  | "endedAt"
  | "distanceMeters"
  | "durationSeconds"
  | "elevationGainMeters"
  | "coordinates"
  | "pendingSync"
  | "syncRejection"
> & {
  recording?: Recording;
  external?: { deviceName?: string };
  xpEarned?: number;
};

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const positiveOrZero = (value: unknown): value is number =>
  finite(value) && value >= 0;
const date = (value: unknown) =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const position = (lng: unknown, lat: unknown) =>
  finite(lng) && finite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90;

function isRecording(value: unknown): value is Recording {
  if (
    !object(value) ||
    !positiveOrZero(value.elapsedDurationMs) ||
    !positiveOrZero(value.activeDurationMs) ||
    !Array.isArray(value.samples) ||
    !Array.isArray(value.segments)
  )
    return false;
  const { samples } = value;
  return (
    samples.every(
      (sample: unknown) =>
        object(sample) &&
        position(sample.longitude, sample.latitude) &&
        finite(sample.timestampMs) &&
        (sample.altitudeMeters == null || finite(sample.altitudeMeters)) &&
        (sample.speedMetersPerSecond == null ||
          positiveOrZero(sample.speedMetersPerSecond)) &&
        (sample.source === "gps" || sample.source === "simulation"),
    ) &&
    value.segments.every(
      (segment: unknown) =>
        object(segment) &&
        Array.isArray(segment.sampleIndices) &&
        segment.sampleIndices.every(
          (index: unknown) =>
            positiveOrZero(index) &&
            Number.isInteger(index) &&
            index < samples.length,
        ),
    )
  );
}

export function isActivityDetail(value: unknown): value is ActivityDetailData {
  return (
    object(value) &&
    typeof value.id === "string" &&
    typeof value.playerId === "string" &&
    ["run", "walk", "bike", "hike", "swim"].some(
      (sport) => sport === value.activityType,
    ) &&
    date(value.startedAt) &&
    date(value.endedAt) &&
    positiveOrZero(value.distanceMeters) &&
    positiveOrZero(value.durationSeconds) &&
    positiveOrZero(value.elevationGainMeters) &&
    (value.xpEarned === undefined || positiveOrZero(value.xpEarned)) &&
    (value.pendingSync === undefined ||
      typeof value.pendingSync === "boolean") &&
    (value.syncRejection === undefined ||
      typeof value.syncRejection === "string") &&
    Array.isArray(value.coordinates) &&
    value.coordinates.every(
      (point: unknown) => Array.isArray(point) && position(point[0], point[1]),
    ) &&
    (value.recording === undefined || isRecording(value.recording)) &&
    (value.external === undefined ||
      (object(value.external) &&
        (value.external.deviceName === undefined ||
          typeof value.external.deviceName === "string")))
  );
}

/** Une interruption du GPS ou une pause sépare les tracés et ne compte dans aucun passage. */
export function analyzeRecording(recording: Recording | undefined) {
  const tracks: LngLat[][] = [];
  const splits: { meters: number; seconds: number }[] = [];
  const measurements: { lowest?: number; highest?: number; fastest?: number } =
    {};
  let meters = 0;
  let seconds = 0;
  if (!recording) return { tracks, splits, measurements };
  for (const segment of recording.segments) {
    if (segment.sampleIndices.length < 2) continue;
    const track: LngLat[] = [];
    let previous: Sample | undefined;
    for (const index of segment.sampleIndices) {
      const sample = recording.samples[index];
      if (sample.altitudeMeters != null) {
        measurements.lowest = Math.min(
          measurements.lowest ?? sample.altitudeMeters,
          sample.altitudeMeters,
        );
        measurements.highest = Math.max(
          measurements.highest ?? sample.altitudeMeters,
          sample.altitudeMeters,
        );
      }
      if (sample.speedMetersPerSecond != null) {
        measurements.fastest = Math.max(
          measurements.fastest ?? 0,
          sample.speedMetersPerSecond,
        );
      }
      const point: LngLat = [sample.longitude, sample.latitude];
      track.push(point);
      if (previous) {
        const distance = haversineMeters(
          [previous.longitude, previous.latitude],
          point,
        );
        const duration = (sample.timestampMs - previous.timestampMs) / 1000;
        if (duration > 0 && distance > 0) {
          let remaining = distance;
          while (meters + remaining >= 1000) {
            const toBoundary = 1000 - meters;
            splits.push({
              meters: 1000,
              seconds: seconds + (duration * toBoundary) / distance,
            });
            remaining -= toBoundary;
            meters = 0;
            seconds = 0;
          }
          meters += remaining;
          seconds += (duration * remaining) / distance;
        }
      }
      previous = sample;
    }
    tracks.push(track);
  }
  if (meters >= 0.5) splits.push({ meters, seconds });
  return { tracks, splits, measurements };
}
