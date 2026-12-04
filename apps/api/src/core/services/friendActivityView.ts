import type { Activity, ActivityType } from '../entities/activity.js';
import {
  maskSeries,
  roundSeries,
  seriesFromCoordinates,
  seriesFromRecording,
  traceEnds,
  type ActivitySeries,
} from './activitySeries.js';

/** Provenance d'une sortie : téléphone, montre importée, ou trajet simulé (recette). */
export type ActivityOrigin = 'phone' | 'watch' | 'simulation';

/**
 * Sortie d'un ami telle que l'API la renvoie. Liste blanche : ni tracé brut, ni enregistrement,
 * ni identifiant de la séance de montre, ni détail du barème d'XP. La série garde le temps,
 * la distance, l'altitude et la vitesse de toute la sortie, mais perd ses positions autour
 * du départ et de l'arrivée.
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
  /** Montre d'origine si elle est connue, sinon null. */
  deviceName: string | null;
  xpEarned: number | null;
  privacyRadiusMeters: number;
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
    deviceName: activity.external?.deviceName ?? null,
    xpEarned: activity.xpEarned ?? null,
    privacyRadiusMeters: activity.privacyRadiusMeters,
    series: maskedSeries(activity),
  };
}

/** Durée écoulée : celle de l'enregistrement, sinon l'écart entre la fin et le début. */
function elapsedSeconds(activity: Activity): number {
  if (activity.recording) return activity.recording.elapsedDurationMs / 1000;
  return (activity.endedAt.getTime() - activity.startedAt.getTime()) / 1000;
}

function activityOrigin(activity: Activity): ActivityOrigin {
  if (activity.external) return 'watch';
  const simulated = activity.recording?.samples.some((sample) => sample.source === 'simulation');
  return simulated ? 'simulation' : 'phone';
}

/**
 * Série de l'enregistrement, ou du tracé à défaut, masquée avec le rayon de la sortie autour
 * des extrémités du tracé stocké, puis arrondie pour l'envoi.
 */
function maskedSeries(activity: Activity): ActivitySeries {
  const series = activity.recording
    ? seriesFromRecording(activity.recording)
    : seriesFromCoordinates(activity.coordinates);
  const masked = maskSeries(series, traceEnds(activity.coordinates), activity.privacyRadiusMeters);
  return roundSeries(masked);
}
