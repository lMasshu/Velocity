import { useEffect, useRef, useState } from "react";
import type { GeneratedQuest } from "../services/questGenerator";
import { pointAlongRoute } from "../services/geo";
import type { DailyQuestFix } from "../services/apiClient";
import {
  advanceQuestRun,
  createQuestRun,
  type QuestRunState,
} from "../services/questProgress";
import {
  useGeolocationTracker,
  type GeolocationStatus,
  type TrackedPosition,
} from "./useGeolocationTracker";

// La simulation de marche est réservée au développement (ou activée par variable).
export const GPS_SIMULATION_AVAILABLE =
  import.meta.env.DEV || import.meta.env.VITE_GPS_SIMULATION === "true";

const SIMULATION_SPEED_METERS_PER_SECOND = 3.0; // ~10.8 km/h (allure de course modérée)

interface QuestRun {
  state: QuestRunState;
  position: TrackedPosition | null;
  gpsStatus: GeolocationStatus;
  gpsError: string | null;
  simulating: boolean;
  toggleSimulation: () => void;
  fixes: DailyQuestFix[];
}

/**
 * Déroule une quête : suit le GPS, lance le chrono dès l'acceptation et
 * valide les points de passage jusqu'à la victoire ou l'échec.
 * À utiliser avec une `key` basée sur l'id de la quête pour repartir de zéro.
 */
export function useQuestRun(
  quest: GeneratedQuest,
  externalPosition?: TrackedPosition | null,
  externalSimulating?: boolean,
  resumedFixes: DailyQuestFix[] = [],
  persistFixes?: (fixes: DailyQuestFix[]) => void,
): QuestRun {
  const [state, setState] = useState<QuestRunState>(() => {
    const startedAt = quest.attempt?.startedAt;
    const initial = createQuestRun(quest);
    if (startedAt === undefined) return initial;
    const restored = resumedFixes.reduce((previous, fix) => {
      const timestamp = fix.timestamp - startedAt;
      return advanceQuestRun(
        previous,
        quest,
        { ...fix, timestamp },
        timestamp / 1000,
      );
    }, initial);
    return advanceQuestRun(
      restored,
      quest,
      null,
      (Date.now() - startedAt) / 1000,
    );
  });
  const [internalSimulating, setInternalSimulating] = useState(false);
  const [simulatedPosition, setSimulatedPosition] =
    useState<TrackedPosition | null>(null);

  const startedAtRef = useRef(quest.attempt?.startedAt ?? Date.now());
  const fixesRef = useRef<DailyQuestFix[]>([...resumedFixes]);
  const simulatedDistanceRef = useRef(0);

  const isRunning = state.status === "running";
  const simulating =
    externalSimulating !== undefined ? externalSimulating : internalSimulating;

  const tracker = useGeolocationTracker(
    externalPosition === undefined && isRunning && !simulating,
  );
  const position =
    externalPosition !== undefined
      ? externalPosition
      : simulating
        ? simulatedPosition
        : tracker.position;

  const elapsedSeconds = () => (Date.now() - startedAtRef.current) / 1000;

  // Chrono : mis à jour chaque seconde tant que la quête est en cours
  useEffect(() => {
    if (!isRunning) return;

    const timer = window.setInterval(() => {
      setState((previous) =>
        advanceQuestRun(previous, quest, null, elapsedSeconds()),
      );
    }, 1000);

    return () => window.clearInterval(timer);
  }, [isRunning, quest]);

  // Chaque nouvelle position peut valider un point de passage
  useEffect(() => {
    if (
      !position ||
      !isRunning ||
      ((quest.attempt || quest.type === "distance") && simulating)
    )
      return;
    if (quest.attempt) {
      const lastTimestamp =
        fixesRef.current.at(-1)?.timestamp ?? startedAtRef.current;
      if (
        position.timestamp <= lastTimestamp ||
        position.timestamp > Date.now() ||
        position.accuracy === null ||
        !Number.isFinite(position.accuracy) ||
        position.accuracy < 0
      )
        return;
      fixesRef.current.push({
        coords: position.coords,
        accuracy: position.accuracy,
        timestamp: Math.round(position.timestamp),
      });
      persistFixes?.(fixesRef.current);
    }

    setState((previous) =>
      advanceQuestRun(
        previous,
        quest,
        {
          coords: position.coords,
          accuracy: position.accuracy,
          timestamp: Math.round(position.timestamp - startedAtRef.current),
        },
        elapsedSeconds(),
      ),
    );
  }, [position, quest, simulating, isRunning, persistFixes]);

  // Simulation interne (utilisée uniquement en mode autonome sans externalPosition)
  useEffect(() => {
    if (externalPosition !== undefined || !simulating || !isRunning) return;

    const walker = window.setInterval(() => {
      simulatedDistanceRef.current += SIMULATION_SPEED_METERS_PER_SECOND;

      const coords = pointAlongRoute(
        quest.route.coordinates,
        simulatedDistanceRef.current,
      );

      if (coords) {
        setSimulatedPosition({
          coords,
          latitude: coords[1],
          longitude: coords[0],
          altitude: 45,
          accuracy: 5,
          speed: SIMULATION_SPEED_METERS_PER_SECOND,
          heading: 0,
          altitudeAccuracy: 1,
          timestamp: Date.now(),
        });
      }
    }, 1000);

    return () => window.clearInterval(walker);
  }, [simulating, isRunning, quest, externalPosition]);

  const toggleSimulation = () => {
    setInternalSimulating((current) => !current);
  };

  return {
    state,
    position,
    gpsStatus: tracker.status,
    gpsError: tracker.error,
    simulating,
    toggleSimulation,
    fixes: fixesRef.current,
  };
}
