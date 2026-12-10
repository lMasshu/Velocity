import type { Activity, ActivityType } from '../entities/activity.js';
import { isSimulatedRecording } from '../entities/activityRecording.js';
import {
  roundSeries,
  seriesFromCoordinates,
  seriesFromRecording,
  type ActivitySeries,
  type SeriesPoint,
} from './activitySeries.js';

/** Provenance d'une sortie : téléphone, montre importée, ou trajet simulé (recette). */
export type ActivityOrigin = 'phone' | 'watch' | 'simulation';

/**
 * Sortie d'un ami telle que l'API la renvoie. Liste blanche : ni tracé, ni enregistrement,
 * ni identifiant de la séance de montre, ni détail du barème d'XP. La série garde le temps,
 * la distance, l'altitude et la vitesse de toute la sortie, mais aucune position : la carte
 * reste réservée au propriétaire tant que le départ et l'arrivée ne sont pas protégés (#120).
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

/** Construit la vue d'une sortie pour un ami, champ par champ. */
export function friendActivityView(activity: Activity): FriendActivityDetail {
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
    series: seriesWithoutPositions(activity),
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

/**
 * Série de l'enregistrement, ou du tracé à défaut, arrondie pour l'envoi puis privée de
 * toutes ses positions : un ami lit les chiffres et les graphiques, pas la carte.
 */
function seriesWithoutPositions(activity: Activity): ActivitySeries {
  const series = activity.recording
    ? seriesFromRecording(activity.recording)
    : seriesFromCoordinates(activity.coordinates);

  return roundSeries(series).map((portion) =>
    portion.map(([seconds, meters, altitude, speed]): SeriesPoint => [seconds, meters, altitude, speed, null, null]),
  );
}
