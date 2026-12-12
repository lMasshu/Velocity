/**
 * Dénivelé à partir de l'altitude GPS, qui tremble de 1 à 3 m d'un point à l'autre même
 * sur du plat. Compter chaque écart de plus de 0,5 m comptait ce tremblement deux fois,
 * en montée et en descente (168 m de D+ au lieu de 67 m sur une sortie de 3 km).
 *
 * L'altitude est d'abord lissée (moyenne exponentielle sur environ 5 s), puis une montée
 * ou une descente ne compte qu'à partir de 2 m d'écart avec la dernière altitude retenue.
 */
export const ELEVATION_SMOOTHING_SECONDS = 5;
export const ELEVATION_THRESHOLD_METERS = 2;

export interface ElevationTracker {
  /** Altitude lissée. */
  smoothedMeters: number;
  /** Dernière altitude retenue : les écarts se mesurent depuis elle. */
  referenceMeters: number;
  seconds: number;
}

export interface ElevationStep {
  tracker: ElevationTracker;
  gainMeters: number;
  lossMeters: number;
}

/** Ajoute une altitude mesurée à `seconds` ; sans suivi, elle devient la référence. */
export function trackElevation(
  tracker: ElevationTracker | null,
  altitudeMeters: number,
  seconds: number,
): ElevationStep {
  if (!tracker)
    return {
      tracker: {
        smoothedMeters: altitudeMeters,
        referenceMeters: altitudeMeters,
        seconds,
      },
      gainMeters: 0,
      lossMeters: 0,
    };

  const elapsed = Math.max(0, seconds - tracker.seconds);
  const weight = 1 - Math.exp(-elapsed / ELEVATION_SMOOTHING_SECONDS);
  const smoothedMeters =
    tracker.smoothedMeters + weight * (altitudeMeters - tracker.smoothedMeters);
  const change = smoothedMeters - tracker.referenceMeters;
  if (Math.abs(change) < ELEVATION_THRESHOLD_METERS)
    return {
      tracker: {
        smoothedMeters,
        referenceMeters: tracker.referenceMeters,
        seconds,
      },
      gainMeters: 0,
      lossMeters: 0,
    };

  return {
    tracker: { smoothedMeters, referenceMeters: smoothedMeters, seconds },
    gainMeters: Math.max(0, change),
    lossMeters: Math.max(0, -change),
  };
}
