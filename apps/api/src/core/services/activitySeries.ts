import type { CoordinatePair } from '../entities/activity.js';
import type { RecordedSample, TrackSegment } from '../entities/activityRecording.js';
import { distanceMeters } from './homeZone.js';

/** Ce que la série lit d'un enregistrement v1. */
export interface SeriesRecording {
  samples: Pick<
    RecordedSample,
    'latitude' | 'longitude' | 'timestampMs' | 'altitudeMeters' | 'speedMetersPerSecond'
  >[];
  segments: Pick<TrackSegment, 'sampleIndices'>[];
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
  start: CoordinatePair;
  end: CoordinatePair;
}

/** Rayons proposés au joueur pour masquer le départ et l'arrivée d'une sortie. */
export const PRIVACY_RADII_METERS = [0, 100, 200, 500, 1000] as const;
export type PrivacyRadiusMeters = (typeof PRIVACY_RADII_METERS)[number];
export const DEFAULT_PRIVACY_RADIUS_METERS: PrivacyRadiusMeters = 200;

const round = (value: number, decimals: number) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const roundOrNull = (value: number | null, decimals: number) =>
  value === null ? null : round(value, decimals);

const pointDistance = (a: CoordinatePair, b: CoordinatePair) =>
  distanceMeters({ longitude: a[0], latitude: a[1] }, { longitude: b[0], latitude: b[1] });

/**
 * Série d'un enregistrement : seuls les points retenus par les segments comptent, comme
 * pour la distance de la sortie. Les cumuls continuent d'une portion à la suivante,
 * sans rien ajouter pour la pause ou la coupure qui les sépare.
 */
export function seriesFromRecording(recording: SeriesRecording): ActivitySeries {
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
        seconds += Math.max(0, sample.timestampMs - previous.timestampMs) / 1000;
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
export function seriesFromCoordinates(coordinates: CoordinatePair[]): ActivitySeries {
  if (coordinates.length < 2) return [];

  let meters = 0;
  const portion = coordinates.map((point, index): SeriesPoint => {
    if (index > 0) meters += pointDistance(coordinates[index - 1], point);
    return [null, meters, null, null, point[0], point[1]];
  });
  return [portion];
}

/** Extrémités du tracé stocké, ou null sans tracé. */
export function traceEnds(coordinates: CoordinatePair[]): TraceEnds | null {
  if (coordinates.length === 0) return null;
  return { start: coordinates[0], end: coordinates[coordinates.length - 1] };
}

/** Vrai si le point est strictement à moins de `radiusMeters` du départ ou de l'arrivée. */
export function isNearTraceEnds(
  point: CoordinatePair,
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
      if (!isNearTraceEnds([longitude, latitude], ends, radiusMeters)) return point;
      return [seconds, meters, altitude, speed, null, null];
    }),
  );
}

/** Arrondi d'envoi, fait en dernier pour ne pas cumuler les erreurs. */
export function roundSeries(series: ActivitySeries): ActivitySeries {
  return series.map((portion) =>
    portion.map(([seconds, meters, altitude, speed, longitude, latitude]): SeriesPoint => [
      roundOrNull(seconds, 1),
      round(meters, 1),
      roundOrNull(altitude, 1),
      roundOrNull(speed, 2),
      roundOrNull(longitude, 6),
      roundOrNull(latitude, 6),
    ]),
  );
}

/** Points d'une vignette de tracé (fil des amis), toutes parties confondues. */
export const TRACE_THUMBNAIL_MAX_POINTS = 150;

/** Environ un mètre : bien assez pour un dessin de quelques dizaines de pixels. */
const TRACE_THUMBNAIL_DECIMALS = 5;

/**
 * Parties visibles d'un tracé pour un ami : les points à moins de `radiusMeters` du départ
 * ou de l'arrivée disparaissent (même règle que {@link maskSeries}), et le tracé est coupé
 * à chaque passage dans une zone masquée. Avec un rayon de 0, le tracé reste entier.
 */
export function visibleTraceParts(coordinates: CoordinatePair[], radiusMeters: number): CoordinatePair[][] {
  const ends = traceEnds(coordinates);
  const parts: CoordinatePair[][] = [];
  let part: CoordinatePair[] = [];

  for (const point of coordinates) {
    const masked = ends !== null && radiusMeters > 0 && isNearTraceEnds(point, ends, radiusMeters);
    if (!masked) {
      part.push(point);
      continue;
    }
    if (part.length > 0) parts.push(part);
    part = [];
  }

  if (part.length > 0) parts.push(part);
  return parts;
}

/**
 * Vignette prête à envoyer : les parties d'au moins deux points, `maxPoints` points au plus
 * au total, à 5 décimales. `null` quand il ne reste rien à dessiner.
 */
export function traceThumbnail(
  parts: CoordinatePair[][],
  maxPoints: number = TRACE_THUMBNAIL_MAX_POINTS,
): CoordinatePair[][] | null {
  const drawable = parts.filter((part) => part.length >= 2);
  const thinned = thinTraceParts(drawable, maxPoints);
  if (thinned.length === 0) return null;

  return thinned.map((part) =>
    part.map(([longitude, latitude]): CoordinatePair => [
      round(longitude, TRACE_THUMBNAIL_DECIMALS),
      round(latitude, TRACE_THUMBNAIL_DECIMALS),
    ]),
  );
}

const countPoints = (parts: CoordinatePair[][]) => parts.reduce((total, part) => total + part.length, 0);

/**
 * Ramène les parties à `maxPoints` points au total. Chacune garde ses deux extrémités et une
 * part des points proportionnelle à sa taille ; s'il y a trop de parties pour leur laisser
 * deux points chacune, seules les plus longues restent.
 */
function thinTraceParts(parts: CoordinatePair[][], maxPoints: number): CoordinatePair[][] {
  if (countPoints(parts) <= maxPoints) return parts;

  const kept = longestParts(parts, Math.floor(maxPoints / 2));
  const keptPoints = countPoints(kept);
  if (keptPoints <= maxPoints) return kept;

  // Calcul en entiers : la somme des parts arrondies par défaut ne dépasse jamais le plafond.
  const endpoints = 2 * kept.length;
  return kept.map((part) => {
    const share = Math.floor(((part.length - 2) * (maxPoints - endpoints)) / (keptPoints - endpoints));
    return evenlySpaced(part, 2 + share);
  });
}

/** Les `count` parties qui ont le plus de points, dans leur ordre d'origine. */
function longestParts(parts: CoordinatePair[][], count: number): CoordinatePair[][] {
  if (parts.length <= count) return parts;

  const kept = new Set(
    parts
      .map((part, index) => ({ index, length: part.length }))
      .sort((a, b) => b.length - a.length || a.index - b.index)
      .slice(0, count)
      .map(({ index }) => index),
  );
  return parts.filter((_, index) => kept.has(index));
}

/** `count` points régulièrement espacés de la partie (au moins 2), ses extrémités comprises. */
function evenlySpaced(part: CoordinatePair[], count: number): CoordinatePair[] {
  if (count >= part.length) return part;

  const step = (part.length - 1) / (count - 1);
  return Array.from({ length: count }, (_, index) => part[Math.round(index * step)]);
}
