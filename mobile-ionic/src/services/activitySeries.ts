import type { RecordedSample, TrackSegment } from "../data/activityRecording";
import type { LngLat } from "./geo";

/**
 * Portage exact de `apps/api/src/core/services/activitySeries.ts` : l'API et l'appli
 * doivent produire la même série, au dixième près (fixture commune
 * `apps/api/src/core/services/__fixtures__/activity-series.json`).
 */

/**
 * Ce que la série lit d'un enregistrement v1. L'altitude et la vitesse peuvent manquer
 * dans un enregistrement relu par `isActivityDetail` : elles valent alors null.
 */
export interface SeriesRecording {
  samples: (Pick<RecordedSample, "latitude" | "longitude" | "timestampMs"> &
    Partial<Pick<RecordedSample, "altitudeMeters" | "speedMetersPerSecond">>)[];
  segments: Pick<TrackSegment, "sampleIndices">[];
}

/**
 * Point d'une série : [temps actif cumulé (s), distance cumulée (m), altitude (m),
 * vitesse (m/s), longitude, latitude]. Le temps est null pour un tracé sans horodatage ;
 * la position est null dans une zone masquée.
 */
export type SeriesPoint = [
  seconds: number | null,
  meters: number,
  altitudeMeters: number | null,
  speedMetersPerSecond: number | null,
  longitude: number | null,
  latitude: number | null,
];

/** Une portion par segment continu : une pause ou une coupure GPS sépare deux portions. */
export type ActivitySeries = SeriesPoint[][];

/** Premier et dernier point du tracé, autour desquels la carte est masquée. */
export interface TraceEnds {
  start: LngLat;
  end: LngLat;
}

/** Rayons proposés au joueur pour masquer le départ et l'arrivée d'une sortie. */
export const PRIVACY_RADII_METERS = [0, 100, 200, 500, 1000] as const;
export type PrivacyRadiusMeters = (typeof PRIVACY_RADII_METERS)[number];
export const DEFAULT_PRIVACY_RADIUS_METERS: PrivacyRadiusMeters = 200;

const EARTH_RADIUS_METERS = 6_371_000;

/**
 * Haversine recopiée opération par opération de `distanceMeters`
 * (`apps/api/src/core/services/homeZone.ts`), et non de `haversineMeters` (`./geo`) :
 * `rad(b - a)` n'arrondit pas comme `rad(b) - rad(a)`, et la série doit rester
 * identique des deux côtés.
 */
function distanceMeters(
  a: { longitude: number; latitude: number },
  b: { longitude: number; latitude: number },
): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

const round = (value: number, decimals: number) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const roundOrNull = (value: number | null, decimals: number) =>
  value === null ? null : round(value, decimals);

const pointDistance = (a: LngLat, b: LngLat) =>
  distanceMeters(
    { longitude: a[0], latitude: a[1] },
    { longitude: b[0], latitude: b[1] },
  );

/**
 * Série d'un enregistrement : seuls les points retenus par les segments comptent, comme
 * pour la distance de la sortie. Les cumuls continuent d'une portion à la suivante,
 * sans rien ajouter pour la pause ou la coupure qui les sépare.
 */
export function seriesFromRecording(
  recording: SeriesRecording,
): ActivitySeries {
  const series: ActivitySeries = [];
  let seconds = 0;
  let meters = 0;

  for (const segment of recording.segments) {
    const samples = segment.sampleIndices.flatMap((index) => {
      const sample = recording.samples[index];
      return sample ? [sample] : [];
    });
    if (samples.length < 2) continue;

    const portion: SeriesPoint[] = [];
    samples.forEach((sample, index) => {
      if (index > 0) {
        const previous = samples[index - 1];
        meters += distanceMeters(previous, sample);
        seconds +=
          Math.max(0, sample.timestampMs - previous.timestampMs) / 1000;
      }
      portion.push([
        seconds,
        meters,
        sample.altitudeMeters ?? null,
        sample.speedMetersPerSecond ?? null,
        sample.longitude,
        sample.latitude,
      ]);
    });
    series.push(portion);
  }

  return series;
}

/** Série d'un tracé sans horodatage (ancienne sortie ou import) : distance et positions seules. */
export function seriesFromCoordinates(coordinates: LngLat[]): ActivitySeries {
  if (coordinates.length < 2) return [];

  let meters = 0;
  const portion = coordinates.map((point, index): SeriesPoint => {
    if (index > 0) meters += pointDistance(coordinates[index - 1], point);
    return [null, meters, null, null, point[0], point[1]];
  });
  return [portion];
}

/** Extrémités du tracé stocké, ou null sans tracé. */
export function traceEnds(coordinates: LngLat[]): TraceEnds | null {
  if (coordinates.length === 0) return null;
  return { start: coordinates[0], end: coordinates[coordinates.length - 1] };
}

/** Vrai si le point est strictement à moins de `radiusMeters` du départ ou de l'arrivée. */
export function isNearTraceEnds(
  point: LngLat,
  ends: TraceEnds,
  radiusMeters: number,
): boolean {
  return (
    pointDistance(point, ends.start) < radiusMeters ||
    pointDistance(point, ends.end) < radiusMeters
  );
}

/**
 * Retire les positions proches du départ et de l'arrivée : le temps, la distance,
 * l'altitude et la vitesse restent, pour que les statistiques couvrent toute la sortie.
 */
export function maskSeries(
  series: ActivitySeries,
  ends: TraceEnds | null,
  radiusMeters: number,
): ActivitySeries {
  if (!ends || radiusMeters <= 0) return series;

  return series.map((portion) =>
    portion.map((point): SeriesPoint => {
      const [seconds, meters, altitude, speed, longitude, latitude] = point;
      if (longitude === null || latitude === null) return point;
      if (!isNearTraceEnds([longitude, latitude], ends, radiusMeters))
        return point;
      return [seconds, meters, altitude, speed, null, null];
    }),
  );
}

/** Arrondi d'envoi, fait en dernier pour ne pas cumuler les erreurs. */
export function roundSeries(series: ActivitySeries): ActivitySeries {
  return series.map((portion) =>
    portion.map(
      ([
        seconds,
        meters,
        altitude,
        speed,
        longitude,
        latitude,
      ]): SeriesPoint => [
        roundOrNull(seconds, 1),
        round(meters, 1),
        roundOrNull(altitude, 1),
        roundOrNull(speed, 2),
        roundOrNull(longitude, 6),
        roundOrNull(latitude, 6),
      ],
    ),
  );
}
