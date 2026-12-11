import type { Activity, ActivityType, CoordinatePair } from '../entities/activity.js';
import type { TrackPrivacy } from '../entities/player.js';
import { isSimulatedRecording } from '../entities/activityRecording.js';
import {
  roundSeries,
  seriesFromCoordinates,
  seriesFromRecording,
  type ActivitySeries,
  type SeriesPoint,
} from './activitySeries.js';
import {
  maskDiscs,
  maskSeries,
  MIN_VISIBLE_METERS,
  seriesPositions,
  seriesVisibleMeters,
  sharesTrack,
} from './trackPrivacy.js';

/** Provenance d'une sortie : téléphone, montre importée, ou trajet simulé (recette). */
export type ActivityOrigin = 'phone' | 'watch' | 'simulation';

/**
 * Sortie d'un ami telle que l'API la renvoie. Liste blanche : ni tracé brut, ni
 * enregistrement, ni identifiant de la séance de montre, ni détail du barème d'XP, ni
 * réglage de la carte. La série vient de {@link followerSeries} : les positions n'y
 * figurent que si le joueur montre sa carte, hors des disques masqués (#120).
 */
export interface FriendActivityDetail {
  id: string;
  activityType: ActivityType;
  startedAt: Date;
  endedAt: Date;
  durationSeconds: number;
  distanceMeters: number;
  elevationGainMeters: number;
  /** Durée totale de la sortie, pauses comprises (s). */
  elapsedSeconds: number;
  origin: ActivityOrigin;
  /** Marque de la montre d'origine si elle est reconnue, sinon null. */
  deviceName: string | null;
  xpEarned: number | null;
  series: ActivitySeries;
}

/**
 * Construit la vue d'une sortie pour un ami, champ par champ. `privacy` est le réglage de
 * la carte du propriétaire de la sortie ; sans lui, la carte reste cachée.
 */
export function friendActivityView(activity: Activity, privacy?: TrackPrivacy): FriendActivityDetail {
  return {
    id: activity.id,
    activityType: activity.activityType,
    startedAt: activity.startedAt,
    endedAt: activity.endedAt,
    durationSeconds: activity.durationSeconds,
    distanceMeters: activity.distanceMeters,
    elevationGainMeters: activity.elevationGainMeters,
    elapsedSeconds: elapsedSeconds(activity),
    origin: activityOrigin(activity),
    deviceName: deviceBrand(activity.external?.deviceName),
    xpEarned: activity.xpEarned ?? null,
    series: followerSeries(activity, privacy),
  };
}

/** Durée écoulée : celle de l'enregistrement, sinon l'écart entre la fin et le début. */
function elapsedSeconds(activity: Activity): number {
  if (activity.recording) return activity.recording.elapsedDurationMs / 1000;
  return (activity.endedAt.getTime() - activity.startedAt.getTime()) / 1000;
}

function activityOrigin(activity: Activity): ActivityOrigin {
  if (activity.external) return 'watch';
  return isSimulatedRecording(activity.recording) ? 'simulation' : 'phone';
}

/**
 * Marques cherchées dans le nom d'une montre, dans cet ordre. Le libellé combiné vient de
 * Google Fit (`watchDevice.ts` côté mobile), qui ne dit pas laquelle des deux a servi. Le nom
 * d'une gamme peut être collé à son numéro (« Galaxy Watch6 ») : pas de limite de mot après.
 */
const DEVICE_BRANDS: [pattern: RegExp, brand: string][] = [
  [/\bpixel\s*watch\s*\/\s*fitbit\b/i, 'Pixel Watch / Fitbit'],
  [/\bapple\s*watch/i, 'Apple Watch'],
  [/\bpixel\s*watch/i, 'Pixel Watch'],
  [/\bgarmin\b/i, 'Garmin'],
  [/\bsamsung\b|\bgalaxy\s*watch/i, 'Samsung Galaxy Watch'],
  [/\bfitbit\b/i, 'Fitbit'],
  [/\bpolar\b/i, 'Polar'],
  [/\bcoros\b/i, 'Coros'],
  [/\bsuunto\b/i, 'Suunto'],
  [/\bhuawei\b/i, 'Huawei'],
  [/\bxiaomi\b|\bmi\s*band/i, 'Xiaomi'],
  [/\bamazfit\b/i, 'Amazfit'],
  [/\bwahoo\b/i, 'Wahoo'],
];

/**
 * Marque de la montre, ou null si son nom n'en contient aucune connue. Le nom vient de
 * l'appareil et peut porter le prénom de son propriétaire (« Apple Watch de Marie ») :
 * un ami ne voit que la marque.
 */
export function deviceBrand(deviceName: string | undefined): string | null {
  if (!deviceName) return null;
  return DEVICE_BRANDS.find(([pattern]) => pattern.test(deviceName))?.[1] ?? null;
}

/** Série de l'enregistrement, ou du tracé à défaut, arrondie pour l'envoi. */
function roundedSeries(activity: Activity): ActivitySeries {
  return roundSeries(
    activity.recording ? seriesFromRecording(activity.recording) : seriesFromCoordinates(activity.coordinates),
  );
}

const withoutPositions = (series: ActivitySeries): ActivitySeries =>
  series.map((portion) =>
    portion.map(([seconds, meters, altitude, speed]): SeriesPoint => [seconds, meters, altitude, speed, null, null]),
  );

/** Départ et arrivée de la sortie : ceux du tracé, sinon ceux de la série. */
/**
 * Extrémités à masquer : celles du tracé et celles de la série, tirée de l'enregistrement
 * quand il existe. L'application les fait coïncider, mais rien ne le garantit pour un autre
 * client : masquer les deux ne coûte que deux disques de plus.
 */
function trackEnds(activity: Activity, series: ActivitySeries): CoordinatePair[] {
  const { coordinates } = activity;
  const positions = seriesPositions(series).flat();
  return [
    ...(coordinates.length >= 2 ? [coordinates[0], coordinates[coordinates.length - 1]] : []),
    ...(positions.length >= 2 ? [positions[0], positions[positions.length - 1]] : []),
  ];
}

/**
 * Série vue par un abonné. Carte montrée : seule la partie hors des disques masqués, avec
 * ses positions, le temps et la distance repartant de zéro (`maskSeries`). Carte cachée,
 * ou partie visible trop courte : toute la sortie, sans aucune position.
 */
export function followerSeries(activity: Activity, privacy: TrackPrivacy | undefined): ActivitySeries {
  const series = roundedSeries(activity);
  const ends = sharesTrack(privacy) ? trackEnds(activity, series) : [];
  if (privacy && ends.length > 0) {
    const masked = roundSeries(maskSeries(series, maskDiscs(ends, privacy)));
    if (seriesVisibleMeters(masked) >= MIN_VISIBLE_METERS) return masked;
  }
  return withoutPositions(series);
}

/**
 * Ce que les abonnés voient de la carte, pour l'aperçu du propriétaire : `null` si la carte
 * leur est cachée, une liste vide si rien n'en reste de visible.
 */
export function followerTrace(activity: Activity, privacy: TrackPrivacy | undefined): CoordinatePair[][] | null {
  if (!sharesTrack(privacy)) return null;
  return seriesPositions(followerSeries(activity, privacy));
}
