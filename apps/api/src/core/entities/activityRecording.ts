/** Wire contract v1. Kept compatible with the mobile activityRecording DTO. */
export interface RecordedSample {
  latitude: number;
  longitude: number;
  timestampMs: number;
  altitudeMeters: number | null;
  horizontalAccuracyMeters: number | null;
  speedMetersPerSecond: number | null;
  speedSource: 'native' | 'derived' | null;
  source: 'gps' | 'simulation';
}
export interface RecordingEvent {
  type: 'start' | 'pause' | 'resume' | 'finish';
  timestampMs: number;
}
export interface TrackSegment {
  sampleIndices: number[];
  reason: 'start' | 'resume' | 'gps-gap' | 'source-change';
}
/**
 * Sortie produite (au moins en partie) par le simulateur GPS de l'appli : un échantillon
 * `simulation` suffit. Elle ne compte pas dans les duels (#199) ; la colonne
 * `activities.is_simulated` en garde le résultat à l'enregistrement.
 */
export function isSimulatedRecording(recording: ActivityRecording | undefined | null): boolean {
  return recording?.samples.some((sample) => sample.source === 'simulation') ?? false;
}

export interface ActivityRecording {
  version: 1;
  requestedIntervalMs: 1000;
  samples: RecordedSample[];
  events: RecordingEvent[];
  segments: TrackSegment[];
  elapsedDurationMs: number;
  activeDurationMs: number;
}
