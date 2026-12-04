import type { ActivityDto } from "./apiClient";
import type {
  ActivityRecording,
  RecordedSample,
  TrackSegment,
} from "../data/activityRecording";
import { SPORTS } from "./activityStats";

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
  | "privacyRadiusMeters"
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

/** Borne de la contrainte `privacy_radius_meters` de la table `activities`. */
const MAX_PRIVACY_RADIUS_METERS = 1000;

/** Rayon de masquage lisible : un entier de 0 à 1000 m. */
export function isPrivacyRadius(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_PRIVACY_RADIUS_METERS
  );
}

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
    SPORTS.some(({ id }) => id === value.activityType) &&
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
    (value.privacyRadiusMeters === undefined ||
      isPrivacyRadius(value.privacyRadiusMeters)) &&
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
