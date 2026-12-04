import type { CreateActivityInput } from '../core/entities/activity.js';
import type { ActivityRecording } from '../core/entities/activityRecording.js';
import { recordingSchema } from '../infrastructure/http/recordingSchema.js';

/**
 * Enregistrement complet bâti sur la fixture commune de la série (échantillons et segments,
 * lus tels quels dans le JSON) : départ une seconde avant le premier échantillon, arrivée
 * une seconde après le dernier. Le schéma de l'API vérifie la forme des données lues.
 */
export function seriesFixtureRecording(fixture: {
  samples: { timestampMs: number }[];
  segments: unknown[];
}): ActivityRecording {
  const startMs = fixture.samples[0].timestampMs - 1000;
  const finishMs = fixture.samples[fixture.samples.length - 1].timestampMs + 1000;
  return recordingSchema.parse({
    version: 1,
    requestedIntervalMs: 1000,
    samples: fixture.samples,
    segments: fixture.segments,
    events: [
      { type: 'start', timestampMs: startMs },
      { type: 'finish', timestampMs: finishMs },
    ],
    elapsedDurationMs: finishMs - startMs,
    activeDurationMs: finishMs - startMs,
  });
}

export function recordedActivity(): CreateActivityInput {
  return {
    playerId: 'player-default-001',
    activityType: 'run',
    startedAt: new Date(100000),
    endedAt: new Date(110000),
    durationSeconds: 8,
    distanceMeters: 3.335,
    elevationGainMeters: 1,
    coordinates: [
      [2, 48],
      [2, 48.00003],
      [2, 49],
    ],
    recording: {
      version: 1,
      requestedIntervalMs: 1000,
      elapsedDurationMs: 10000,
      activeDurationMs: 8000,
      events: [
        { type: 'start', timestampMs: 100000 },
        { type: 'pause', timestampMs: 104000 },
        { type: 'resume', timestampMs: 106000 },
        { type: 'finish', timestampMs: 110000 },
      ],
      samples: [
        {
          latitude: 48,
          longitude: 2,
          timestampMs: 101000,
          altitudeMeters: 30,
          horizontalAccuracyMeters: 5,
          speedMetersPerSecond: 3.125,
          speedSource: 'native',
          source: 'gps',
        },
        {
          latitude: 48.00003,
          longitude: 2,
          timestampMs: 102000,
          altitudeMeters: 31,
          horizontalAccuracyMeters: 5,
          speedMetersPerSecond: 3.125,
          speedSource: 'native',
          source: 'gps',
        },
        {
          latitude: 49,
          longitude: 2,
          timestampMs: 107000,
          altitudeMeters: null,
          horizontalAccuracyMeters: 5,
          speedMetersPerSecond: null,
          speedSource: null,
          source: 'gps',
        },
        {
          latitude: 49,
          longitude: 2,
          timestampMs: 108000,
          altitudeMeters: null,
          horizontalAccuracyMeters: null,
          speedMetersPerSecond: null,
          speedSource: null,
          source: 'gps',
        },
      ],
      segments: [
        { reason: 'start', sampleIndices: [0, 1] },
        { reason: 'resume', sampleIndices: [2] },
      ],
    },
  };
}
