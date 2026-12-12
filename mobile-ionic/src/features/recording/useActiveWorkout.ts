import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { calculateBearing } from "../../services/geo";
import {
  advanceGpsSimulation,
  createGpsSimulationCourse,
  DEFAULT_SIMULATION_ORIGIN,
  type GpsSimulationCourse,
} from "../../services/gpsSimulation";
import type { GeneratedQuest } from "../../services/questGenerator";
import { getLivePace, type LivePaceState } from "../../services/livePace";
import { averagePaceMinPerKm } from "../../services/averagePace";
import {
  initialPaceAlertState,
  paceAlertDisplayState,
  stepPaceAlert,
  type PaceAlertConfig,
  type PaceAlertDisplayZone,
  type PaceAlertState,
} from "../../services/paceAlert";
import { vibratePaceAlert } from "../../services/paceAlertHaptics";
import type { SportType } from "../../services/activityStats";
import {
  createRecordingState,
  reduceRecording,
  getRecordingSnapshot,
  getRecordingDurations,
  maxTrackSpeedMetersPerSecond,
  type RecordingAction,
  type RecordingSnapshot,
} from "./workoutRecording";
import {
  useGeolocationTracker,
  type TrackedPosition,
  type GeolocationStatus,
} from "../../hooks/useGeolocationTracker";

export type WorkoutStatus = "idle" | "recording" | "paused" | "finished";
export type GpsSignalQuality = "optimal" | "weak" | "none";
export const MAX_ACCURACY_THRESHOLD = 25;

export interface ActiveWorkoutMetrics {
  status: WorkoutStatus;
  elapsedSeconds: number;
  distanceMeters: number;
  distanceKm: number;
  speedKmh: number;
  paceMinPerKm: string;
  paceState: LivePaceState;
  /** Allure moyenne « m:ss » de toute la sortie, pauses exclues (« --:-- » sous 25 m). */
  averagePaceMinPerKm: string;
  elevationGainMeters: number;
  trackCoordinates: [number, number][];
  trackSegments: [number, number][][];
  recordingSnapshot: RecordingSnapshot | null;
  recordingError: string | null;
  recordingSessionId: number;
  currentPosition: TrackedPosition | null;
  gpsStatus: GeolocationStatus;
  gpsError: string | null;
  gpsQuality: GpsSignalQuality;
  simulating: boolean;
  paceAlert: PaceAlertMetric;
}

export interface PaceAlertMetric {
  /** Alerte choisie au départ et pas encore coupée pendant la sortie. */
  enabled: boolean;
  config: PaceAlertConfig | null;
  zone: PaceAlertDisplayZone | null;
}

export interface ActiveWorkoutController {
  metrics: ActiveWorkoutMetrics;
  startWorkout: () => void;
  pauseWorkout: (timestampMs?: number) => void;
  resumeWorkout: () => void;
  /**
   * Termine la séance (à `timestampMs`, par défaut maintenant) et renvoie l'enregistrement
   * final ; null si rien n'était en cours.
   */
  finishWorkout: (timestampMs?: number) => RecordingSnapshot | null;
  resetWorkout: () => void;
  toggleSimulation: () => void;
  /** Relance la demande de position GPS (ex. après avoir accordé la permission). */
  retryGps: () => void;
  /** Coupe ou rallume l'alerte d'allure pendant la sortie. */
  togglePaceAlert: () => void;
}

/** Précision annoncée par la simulation : celle d'un bon fix en extérieur. */
const SIMULATED_ACCURACY_METERS = 4;

/** Un point simulé par seconde, bien sous la coupure GPS de l'enregistrement (5 s). */
const SIMULATION_STEP_MS = 1000;

/**
 * Retard que la simulation rattrape point par point. Au-delà, l'ordinateur était en
 * veille : un seul point arrive, que l'enregistrement traite comme une coupure GPS.
 */
const MAX_SIMULATION_CATCH_UP_MS = 15 * 60 * 1000;

/** Tracé simulé en cours et distance déjà parcourue dessus. */
interface SimulationProgress {
  course: GpsSimulationCourse;
  distanceMeters: number;
}

/** Actual measurements and lifecycle events are the source of truth, not timer ticks. */
export function useActiveWorkout(
  activeQuest?: GeneratedQuest | null,
  pageActive = true,
  /** Sport enregistré : il fixe le seuil de saut GPS du tracé. */
  sport: SportType = "run",
  /** Alerte d'allure choisie au départ ; null = pas d'alerte. */
  paceAlert: PaceAlertConfig | null = null,
): ActiveWorkoutController {
  const [session, setSession] = useState(createRecordingState);
  const sessionRef = useRef(session);
  const sessionIdRef = useRef(0);
  const [clock, setClock] = useState(Date.now);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [simulatedPosition, setSimulatedPosition] =
    useState<TrackedPosition | null>(null);
  const simulatedPositionRef = useRef<TrackedPosition | null>(null);
  // Créé au premier point simulé, puis remis à null pour repartir d'un nouveau tracé.
  const simulationRef = useRef<SimulationProgress | null>(null);
  const status = session.status;

  // Alerte d'allure : une cible donnée au départ l'active ; elle se coupe depuis les statistiques.
  const [paceAlertOn, setPaceAlertOn] = useState(false);
  const paceAlertOnRef = useRef(false);
  paceAlertOnRef.current = paceAlertOn;
  const paceConfigRef = useRef(paceAlert);
  paceConfigRef.current = paceAlert;
  const paceAlertStateRef = useRef<PaceAlertState>(initialPaceAlertState());
  const togglePaceAlert = useCallback((): void => {
    paceAlertStateRef.current = initialPaceAlertState();
    setPaceAlertOn((on) => !on);
  }, []);
  useEffect(() => {
    setPaceAlertOn(paceAlert !== null);
    paceAlertStateRef.current = initialPaceAlertState();
  }, [paceAlert]);
  // Pause, fin ou nouvelle sortie : la confirmation repart de zéro.
  useEffect(() => {
    if (status === "recording") return;
    paceAlertStateRef.current = initialPaceAlertState();
  }, [status]);

  const apply = useCallback((action: RecordingAction): void => {
    try {
      const previous = sessionRef.current;
      const next = reduceRecording(previous, action);
      if (
        next !== previous &&
        (action.type === "start" || action.type === "reset")
      )
        sessionIdRef.current++;
      sessionRef.current = next;
      setSession(next);
      setRecordingError(null);
    } catch (error: unknown) {
      setRecordingError(
        error instanceof Error
          ? error.message
          : "Erreur de chronologie de course.",
      );
    }
  }, []);

  const maxTrackSpeed = maxTrackSpeedMetersPerSecond(sport);

  const capturePosition = useCallback(
    (position: TrackedPosition): void => {
      apply({
        type: "sample",
        receivedAtMs: Date.now(),
        maxTrackSpeedMetersPerSecond: maxTrackSpeed,
        sample: {
          latitude: position.latitude,
          longitude: position.longitude,
          timestampMs: position.timestamp,
          altitudeMeters: position.altitude,
          horizontalAccuracyMeters: position.accuracy,
          speedMetersPerSecond: position.speed,
          speedSource: position.speedSource ?? null,
          source: "gps",
        },
      });
      // Alerte d'allure : seules les vraies mesures récentes comptent ; les points
      // rejoués après un retour d'écran sont trop anciens pour être évalués.
      const config = paceConfigRef.current;
      if (
        config &&
        paceAlertOnRef.current &&
        sessionRef.current.status === "recording"
      ) {
        const nowMs = Date.now();
        const pace = getLivePace(position, nowMs, "recording");
        const outcome = stepPaceAlert(
          paceAlertStateRef.current,
          {
            state: pace.state,
            speedMps: position.speed,
            timestampMs: position.timestamp,
          },
          config.target,
          nowMs,
        );
        paceAlertStateRef.current = outcome.state;
        if (outcome.signal) void vibratePaceAlert(outcome.signal);
      }
    },
    [apply, maxTrackSpeed],
  );
  const captureSignalLoss = useCallback(
    (): void => apply({ type: "signalLost" }),
    [apply],
  );
  const tracker = useGeolocationTracker(
    // Les onglets Ionic restent montés : sans sortie en cours, on ne suit le GPS
    // que lorsque la carte est affichée (pas de veille à 1 Hz en arrière-plan).
    !simulating &&
      (pageActive || status === "recording" || status === "paused"),
    capturePosition,
    captureSignalLoss,
    // Sortie en cours ou en pause : le suivi continue écran éteint sur téléphone.
    status === "recording" || status === "paused",
  );
  const { resetSpeedHistory } = tracker;
  // Jusqu'au premier point simulé, le marqueur reste sur la dernière vraie position,
  // d'où la simulation partira.
  const currentPosition = simulating
    ? (simulatedPosition ?? tracker.position)
    : tracker.position;

  // Dernière vraie position : une simulation lancée depuis le GPS part de là.
  const trackerPositionRef = useRef(tracker.position);
  useEffect(() => {
    trackerPositionRef.current = tracker.position;
  }, [tracker.position]);

  // Une autre quête ou un autre sport : la simulation repart d'un nouveau tracé. Une
  // quête part du début de son itinéraire ; sans quête, la boucle part de l'endroit où
  // se trouve le coureur, sans le ramener à son ancien départ.
  useEffect(() => {
    simulationRef.current = null;
  }, [activeQuest?.id, sport]);

  useEffect(() => {
    if (status !== "recording") return;
    const timer = window.setInterval(() => setClock(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [status]);

  useEffect(() => {
    if (status !== "recording" || simulating) return;
    if (tracker.status !== "tracking") {
      apply({ type: "signalLost" });
      return;
    }
    if (!currentPosition) return;
    apply({
      type: "sample",
      receivedAtMs: Date.now(),
      maxTrackSpeedMetersPerSecond: maxTrackSpeed,
      sample: {
        latitude: currentPosition.latitude,
        longitude: currentPosition.longitude,
        timestampMs: currentPosition.timestamp,
        altitudeMeters: currentPosition.altitude,
        horizontalAccuracyMeters: currentPosition.accuracy,
        speedMetersPerSecond: currentPosition.speed,
        speedSource: currentPosition.speedSource ?? null,
        source: simulating ? "simulation" : "gps",
      },
    });
  }, [
    currentPosition,
    tracker.status,
    status,
    simulating,
    apply,
    maxTrackSpeed,
  ]);

  useEffect(() => {
    if (status !== "recording" || !simulating) return;
    // Repart de maintenant à chaque reprise : la pause ne fait pas avancer le coureur.
    let lastTickMs = Date.now();

    const emitSimulatedFix = (
      timestampMs: number,
      elapsedSeconds: number,
      receivedAtMs: number,
    ): void => {
      const progress = simulationRef.current ?? {
        course: createGpsSimulationCourse({
          sport,
          origin:
            simulatedPositionRef.current?.coords ??
            trackerPositionRef.current?.coords ??
            DEFAULT_SIMULATION_ORIGIN,
          route: activeQuest?.route.coordinates,
          seed: timestampMs,
        }),
        distanceMeters: 0,
      };
      const fix = advanceGpsSimulation(
        progress.course,
        progress.distanceMeters,
        elapsedSeconds,
      );
      simulationRef.current = {
        ...progress,
        distanceMeters: fix.distanceMeters,
      };

      // Arrêté à l'arrivée d'une quête, le coureur garde son cap.
      const previous = simulatedPositionRef.current;
      const moved =
        previous !== null &&
        (previous.longitude !== fix.coords[0] ||
          previous.latitude !== fix.coords[1]);
      const position: TrackedPosition = {
        coords: fix.coords,
        longitude: fix.coords[0],
        latitude: fix.coords[1],
        altitude: fix.altitudeMeters,
        speed: fix.speedMetersPerSecond,
        speedSource: "native",
        accuracy: SIMULATED_ACCURACY_METERS,
        heading: moved
          ? calculateBearing(previous.coords, fix.coords)
          : (previous?.heading ?? 0),
        altitudeAccuracy: 1,
        timestamp: timestampMs,
      };
      simulatedPositionRef.current = position;
      apply({
        type: "sample",
        receivedAtMs,
        maxTrackSpeedMetersPerSecond: maxTrackSpeed,
        sample: {
          latitude: position.latitude,
          longitude: position.longitude,
          timestampMs: position.timestamp,
          altitudeMeters: position.altitude,
          horizontalAccuracyMeters: position.accuracy,
          speedMetersPerSecond: position.speed,
          speedSource: "native",
          source: "simulation",
        },
      });
    };

    const timer = window.setInterval(() => {
      const now = Date.now();
      const elapsedMs = now - lastTickMs;
      if (elapsedMs <= 0) return;

      // Un onglet masqué ne réveille ce minuteur qu'une fois par minute. Un seul grand pas
      // serait lu comme une coupure GPS : on rattrape le retard seconde par seconde.
      const steps =
        elapsedMs > MAX_SIMULATION_CATCH_UP_MS
          ? 1
          : Math.max(1, Math.round(elapsedMs / SIMULATION_STEP_MS));
      for (let step = 1; step <= steps; step += 1) {
        emitSimulatedFix(
          lastTickMs + Math.round((elapsedMs * step) / steps),
          elapsedMs / steps / 1000,
          now,
        );
      }
      lastTickMs = now;
      setSimulatedPosition(simulatedPositionRef.current);
    }, SIMULATION_STEP_MS);
    return () => window.clearInterval(timer);
  }, [status, simulating, activeQuest, sport, apply, maxTrackSpeed]);

  const startWorkout = useCallback((): void => {
    resetSpeedHistory?.();
    simulationRef.current = null;
    apply({ type: "start", timestampMs: Date.now() });
  }, [apply, resetSpeedHistory]);
  const pauseWorkout = useCallback(
    (timestampMs = Date.now()): void => apply({ type: "pause", timestampMs }),
    [apply],
  );
  const resumeWorkout = useCallback((): void => {
    resetSpeedHistory?.();
    apply({ type: "resume", timestampMs: Date.now() });
  }, [apply, resetSpeedHistory]);
  const finishWorkout = useCallback(
    (timestampMs?: number): RecordingSnapshot | null => {
      const now = timestampMs ?? Date.now();
      apply({ type: "finish", timestampMs: now });
      // L'état est appliqué de façon synchrone : on peut enregistrer sans attendre le rendu.
      const snapshot = getRecordingSnapshot(sessionRef.current, now);
      return snapshot
        ? {
            ...snapshot,
            recording: {
              ...snapshot.recording,
              ...getRecordingDurations(sessionRef.current, now),
            },
          }
        : null;
    },
    [apply],
  );
  const resetWorkout = useCallback((): void => {
    apply({ type: "reset" });
    // La simulation reste active : son marqueur reste sur la carte, et la prochaine
    // sortie simulée repart de là (ou du début de l'itinéraire d'une quête).
    simulationRef.current = null;
  }, [apply]);
  const toggleSimulation = useCallback((): void => {
    resetSpeedHistory?.();
    // La boucle libre repart de la position du coureur ; l'itinéraire d'une quête
    // reprend là où il en était, sans refaire son début.
    if (simulationRef.current?.course.loops) simulationRef.current = null;
    if (simulating) {
      // Le GPS reprend la main : la prochaine boucle partira de la vraie position.
      simulatedPositionRef.current = null;
      setSimulatedPosition(null);
    }
    setSimulating(!simulating);
    if (!simulating && sessionRef.current.status === "idle")
      apply({ type: "start", timestampMs: Date.now() });
  }, [apply, simulating, resetSpeedHistory]);

  // Clone only on actual journal changes, never the entire history on each 250 ms tick.
  const frozenSnapshot = useMemo(
    () => getRecordingSnapshot(session, Date.now()),
    [session],
  );
  const durations = getRecordingDurations(session, Math.max(clock, Date.now()));
  const recordingSnapshot = frozenSnapshot
    ? {
        ...frozenSnapshot,
        recording: { ...frozenSnapshot.recording, ...durations },
      }
    : null;
  const trackSegments = useMemo(
    (): [number, number][][] =>
      session.recording.segments.map((segment) =>
        segment.sampleIndices.map((index) => {
          const point = session.recording.samples[index];
          return [point.longitude, point.latitude];
        }),
      ),
    [session.recording],
  );
  const trackCoordinates = useMemo(() => trackSegments.flat(), [trackSegments]);
  const latestEvent = session.recording.events.at(-1);
  const pacePosition =
    currentPosition &&
    latestEvent &&
    currentPosition.timestamp > latestEvent.timestampMs &&
    (simulating || tracker.status === "tracking")
      ? currentPosition
      : null;
  const pace = getLivePace(pacePosition, Date.now(), status);
  const distanceKm = Number((session.distanceMeters / 1000).toFixed(2));
  return {
    metrics: {
      status,
      elapsedSeconds: Math.floor(durations.activeDurationMs / 1000),
      distanceMeters: Math.round(session.distanceMeters),
      distanceKm,
      speedKmh: Number(((currentPosition?.speed ?? 0) * 3.6).toFixed(1)),
      paceMinPerKm: pace.paceMinPerKm,
      paceState: pace.state,
      averagePaceMinPerKm: averagePaceMinPerKm(
        session.recording,
        session.distanceMeters,
      ),
      elevationGainMeters: session.elevationGainMeters,
      trackCoordinates,
      trackSegments,
      recordingSnapshot,
      recordingError,
      recordingSessionId: sessionIdRef.current,
      currentPosition,
      gpsStatus: tracker.status,
      gpsError: tracker.error,
      gpsQuality:
        !currentPosition ||
        (status === "recording" && pace.state === "unavailable")
          ? "none"
          : currentPosition.accuracy !== null && currentPosition.accuracy <= 20
            ? "optimal"
            : "weak",
      simulating,
      paceAlert: {
        enabled: paceAlert !== null && paceAlertOn,
        config: paceAlert,
        zone:
          status === "recording" && paceAlertOn && paceAlert
            ? paceAlertDisplayState(
                pace.state,
                pacePosition?.speed ?? null,
                paceAlert.target,
              )
            : null,
      },
    },
    startWorkout,
    pauseWorkout,
    resumeWorkout,
    finishWorkout,
    resetWorkout,
    toggleSimulation,
    retryGps: tracker.retry,
    togglePaceAlert,
  };
}
