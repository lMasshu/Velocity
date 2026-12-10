import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { StrictMode } from "react";
import { haversineMeters } from "../../services/geo";
import type { GeneratedQuest } from "../../services/questGenerator";
import { useActiveWorkout } from "./useActiveWorkout";
import {
  useGeolocationTracker,
  type TrackedPosition,
} from "../../hooks/useGeolocationTracker";

const LYON: [number, number] = [4.8357, 45.764];

/** Quête minimale dont l'itinéraire suit `route`. */
function questAlong(
  route: [number, number][],
  id = "quete-lyon",
): GeneratedQuest {
  return {
    id,
    title: "Les quais de Lyon",
    description: "Rejoindre le pont",
    type: "linear",
    difficulty: "easy",
    xpReward: 100,
    origin: route[0],
    destination: route[route.length - 1],
    waypoints: route,
    route: {
      coordinates: route,
      distanceKm: 0.33,
      durationMinutes: 2,
      elevationGain: 0,
      elevationLoss: 0,
      source: "mapbox",
    },
    createdAt: 0,
  };
}

// Mock de useGeolocationTracker
let mockPosition: TrackedPosition | null = null;
let mockStatus: "idle" | "waiting" | "tracking" | "denied" = "idle";
let mockError: string | null = null;

vi.mock("../../hooks/useGeolocationTracker", () => ({
  useGeolocationTracker: vi.fn(() => ({
    position: mockPosition,
    status: mockStatus,
    error: mockError,
  })),
}));

describe("useActiveWorkout hook", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    mockPosition = null;
    mockStatus = "idle";
    mockError = null;
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("should initialize with idle status and empty metrics", () => {
    const { result } = renderHook(() => useActiveWorkout());

    expect(result.current.metrics.status).toBe("idle");
    expect(result.current.metrics.elapsedSeconds).toBe(0);
    expect(result.current.metrics.distanceMeters).toBe(0);
    expect(result.current.metrics.distanceKm).toBe(0);
    expect(result.current.metrics.speedKmh).toBe(0);
    expect(result.current.metrics.paceMinPerKm).toBe("--:--");
    expect(result.current.metrics.trackCoordinates).toEqual([]);
    expect(result.current.metrics.simulating).toBe(false);
  });

  it("should transition to recording on startWorkout and increment elapsed time", () => {
    const { result } = renderHook(() => useActiveWorkout());

    act(() => {
      result.current.startWorkout();
    });

    expect(result.current.metrics.status).toBe("recording");

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(result.current.metrics.elapsedSeconds).toBe(3);
  });

  it("should pause and resume workout without losing elapsed time", () => {
    const { result } = renderHook(() => useActiveWorkout());

    act(() => {
      result.current.startWorkout();
    });

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.metrics.elapsedSeconds).toBe(5);

    act(() => {
      result.current.pauseWorkout();
    });
    expect(result.current.metrics.status).toBe("paused");

    // En pause, le temps ne doit pas s'incrémenter
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(result.current.metrics.elapsedSeconds).toBe(5);

    // Reprise
    act(() => {
      result.current.resumeWorkout();
    });
    expect(result.current.metrics.status).toBe("recording");

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.metrics.elapsedSeconds).toBe(7);
  });

  it("finishes at the pause timestamp even after waiting for confirmation", () => {
    const { result } = renderHook(() => useActiveWorkout());
    act(() => result.current.startWorkout());
    const finishRequestedAt = Date.now() + 1000;
    vi.setSystemTime(finishRequestedAt + 1);
    act(() => result.current.pauseWorkout(finishRequestedAt));
    vi.setSystemTime(finishRequestedAt + 5000);
    act(() => {
      expect(result.current.finishWorkout(finishRequestedAt)?.endedAtMs).toBe(
        finishRequestedAt,
      );
    });
    expect(result.current.metrics.status).toBe("finished");
  });

  it("should finish and reset workout", () => {
    const { result } = renderHook(() => useActiveWorkout());

    act(() => {
      result.current.startWorkout();
    });

    act(() => {
      vi.advanceTimersByTime(10000);
    });

    act(() => {
      result.current.finishWorkout();
    });
    expect(result.current.metrics.status).toBe("finished");

    act(() => {
      result.current.resetWorkout();
    });
    expect(result.current.metrics.status).toBe("idle");
    expect(result.current.metrics.elapsedSeconds).toBe(0);
  });

  it("should accumulate distance and compute pace when receiving GPS updates", () => {
    const { result, rerender } = renderHook(() => useActiveWorkout());

    act(() => {
      result.current.startWorkout();
    });

    // Premier point : Paris Centre [2.3522, 48.8566]
    act(() => vi.advanceTimersByTime(1000));
    mockPosition = {
      coords: [2.3522, 48.8566],
      longitude: 2.3522,
      latitude: 48.8566,
      altitude: 35,
      speed: 3.0,
      accuracy: 5,
      timestamp: 101000,
    };
    mockStatus = "tracking";
    rerender();

    expect(result.current.metrics.trackCoordinates.length).toBe(1);
    expect(result.current.metrics.distanceMeters).toBe(0);

    // Deuxième point ~95m plus loin après 15 secondes (~6.3 m/s)
    act(() => vi.advanceTimersByTime(15000));
    mockPosition = {
      coords: [2.3535, 48.8566],
      longitude: 2.3535,
      latitude: 48.8566,
      altitude: 38,
      speed: 3.2, // ~11.5 km/h
      accuracy: 5,
      timestamp: 116000,
    };
    rerender();

    expect(result.current.metrics.trackCoordinates.length).toBe(2);
    expect(result.current.metrics.distanceMeters).toBe(0); // GPS gap: no artificial bridge
    expect(result.current.metrics.elevationGainMeters).toBe(0);
    expect(result.current.metrics.paceMinPerKm).toBe("5:13");
  });

  it("should reject inaccurate GPS fixes (accuracy > 25m) and not accumulate false distance", () => {
    const { result, rerender } = renderHook(() => useActiveWorkout());

    act(() => {
      result.current.startWorkout();
    });

    // Point 1 : Valide (accuracy: 6m)
    act(() => vi.advanceTimersByTime(1000));
    mockPosition = {
      coords: [2.3522, 48.8566],
      longitude: 2.3522,
      latitude: 48.8566,
      altitude: 35,
      speed: 3.0,
      accuracy: 6,
      timestamp: 101000,
    };
    mockStatus = "tracking";
    rerender();

    expect(result.current.metrics.trackCoordinates.length).toBe(1);

    // Point 2 : Imprécis (accuracy: 65m - ex: saut triangulé 4G / Wi-Fi)
    act(() => vi.advanceTimersByTime(1000));
    mockPosition = {
      coords: [2.355, 48.858], // Décalage de ~200m
      longitude: 2.355,
      latitude: 48.858,
      altitude: 35,
      speed: 1.0,
      accuracy: 65,
      timestamp: 102000,
    };
    rerender();

    // Doit être ignoré pour le tracé et la distance
    expect(result.current.metrics.trackCoordinates.length).toBe(1);
    expect(result.current.metrics.distanceMeters).toBe(0);
  });

  it("should toggle simulation mode and advance track automatically", () => {
    const { result } = renderHook(() => useActiveWorkout());

    act(() => {
      result.current.startWorkout();
      result.current.toggleSimulation();
    });

    expect(result.current.metrics.simulating).toBe(true);

    // Faire avancer de 3 secondes en simulation
    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(result.current.metrics.trackCoordinates.length).toBeGreaterThan(0);
    expect(result.current.metrics.distanceMeters).toBeGreaterThan(0);
    expect(result.current.metrics.paceState).toBe("moving");
    // L'allure varie autour de 3 m/s (5:33/km), entre 0,75 et 1,3 fois cette vitesse.
    expect(result.current.metrics.speedKmh).toBeGreaterThanOrEqual(8.1);
    expect(result.current.metrics.speedKmh).toBeLessThanOrEqual(14.1);
    expect(result.current.metrics.paceMinPerKm).toMatch(/^[4-7]:[0-5]\d$/);
  });

  it("lance la simulation depuis la dernière position GPS, et non depuis Paris", () => {
    // Comme dans l'application, la page est montée avant le premier fix.
    const { result, rerender } = renderHook(() => useActiveWorkout());
    act(() => result.current.startWorkout());
    act(() => vi.advanceTimersByTime(1000));
    mockStatus = "tracking";
    mockPosition = {
      coords: LYON,
      longitude: LYON[0],
      latitude: LYON[1],
      altitude: 170,
      accuracy: 5,
      speed: 0,
      timestamp: Date.now(),
    };
    rerender();

    act(() => result.current.toggleSimulation());

    // Jusqu'au premier point simulé, le marqueur reste sur la vraie position.
    expect(result.current.metrics.currentPosition?.coords).toEqual(LYON);

    act(() => vi.advanceTimersByTime(2000));

    const position = result.current.metrics.currentPosition;
    expect(position).not.toBeNull();
    expect(haversineMeters(position!.coords, LYON)).toBeLessThan(20);
    // Le premier point simulé ouvre un segment au lieu de prolonger le tracé GPS.
    expect(result.current.metrics.trackSegments).toHaveLength(2);
  });

  it("suit l'itinéraire de la quête sans le recommencer quand on coupe puis relance la simulation", () => {
    const arrival: [number, number] = [LYON[0], LYON[1] + 0.003];
    // Une seule quête pour tous les rendus, comme l'état qui la porte dans Map.tsx.
    const quest = questAlong([LYON, arrival]);
    const { result } = renderHook(() => useActiveWorkout(quest));
    act(() => result.current.toggleSimulation());
    act(() => vi.advanceTimersByTime(1000));

    expect(
      haversineMeters(result.current.metrics.currentPosition!.coords, LYON),
    ).toBeLessThan(5);

    act(() => vi.advanceTimersByTime(30_000));
    const reached = result.current.metrics.currentPosition!;
    act(() => result.current.toggleSimulation());
    act(() => result.current.toggleSimulation());
    act(() => vi.advanceTimersByTime(1000));

    expect(
      haversineMeters(
        result.current.metrics.currentPosition!.coords,
        reached.coords,
      ),
    ).toBeLessThan(5);

    // 333 m à 2,25 m/s au moins : arrivé avant 150 s, le coureur s'y arrête.
    act(() => vi.advanceTimersByTime(200_000));

    expect(
      haversineMeters(result.current.metrics.currentPosition!.coords, arrival),
    ).toBeLessThan(0.01);
    expect(result.current.metrics.speedKmh).toBe(0);
  });

  it("continue depuis le coureur, sans saut, quand la quête se termine en pleine sortie", () => {
    const initialProps: { activeQuest: GeneratedQuest | null } = {
      activeQuest: questAlong([LYON, [LYON[0], LYON[1] + 0.003]]),
    };
    const { result, rerender } = renderHook(
      ({ activeQuest }) => useActiveWorkout(activeQuest),
      { initialProps },
    );
    act(() => result.current.toggleSimulation());
    act(() => vi.advanceTimersByTime(20_000));
    const reached = result.current.metrics.currentPosition!;

    rerender({ activeQuest: null });
    act(() => vi.advanceTimersByTime(1000));

    expect(
      haversineMeters(
        result.current.metrics.currentPosition!.coords,
        reached.coords,
      ),
    ).toBeLessThan(5);
  });

  it("part du début de l'itinéraire quand une autre quête est lancée", () => {
    const bridge: [number, number] = [LYON[0] + 0.01, LYON[1]];
    const initialProps: { activeQuest: GeneratedQuest | null } = {
      activeQuest: questAlong([LYON, [LYON[0], LYON[1] + 0.003]]),
    };
    const { result, rerender } = renderHook(
      ({ activeQuest }) => useActiveWorkout(activeQuest),
      { initialProps },
    );
    act(() => result.current.toggleSimulation());
    act(() => vi.advanceTimersByTime(20_000));

    rerender({
      activeQuest: questAlong(
        [bridge, [bridge[0], bridge[1] + 0.003]],
        "quete-pont",
      ),
    });
    act(() => vi.advanceTimersByTime(1000));

    expect(
      haversineMeters(result.current.metrics.currentPosition!.coords, bridge),
    ).toBeLessThan(5);
  });

  it("rattrape seconde par seconde un minuteur en retard, comme dans un onglet masqué", () => {
    const { result } = renderHook(() => useActiveWorkout());
    act(() => result.current.toggleSimulation());
    act(() => vi.advanceTimersByTime(2000));
    const before = result.current.metrics.distanceMeters;

    // Masqué depuis 5 min, l'onglet ne réveille plus ses minuteurs qu'une fois par minute.
    vi.setSystemTime(Date.now() + 59_000);
    act(() => vi.advanceTimersByTime(1000));

    // 60 s à 2,25 m/s au moins, comptées sans coupure GPS.
    expect(result.current.metrics.distanceMeters - before).toBeGreaterThan(135);
    expect(result.current.metrics.trackSegments).toHaveLength(1);
  });

  it("simule la vitesse du sport enregistré", () => {
    const { result } = renderHook(() => useActiveWorkout(null, true, "bike"));

    act(() => result.current.toggleSimulation());
    act(() => vi.advanceTimersByTime(5000));

    // Vélo : 6,5 m/s de base, entre 0,75 et 1,3 fois cette vitesse.
    expect(result.current.metrics.speedKmh).toBeGreaterThanOrEqual(17.5);
    expect(result.current.metrics.speedKmh).toBeLessThanOrEqual(30.5);
  });

  it("garde le marqueur simulé après une remise à zéro, puis en repart", () => {
    const { result } = renderHook(() => useActiveWorkout());
    act(() => result.current.toggleSimulation());
    act(() => vi.advanceTimersByTime(5000));
    const lastPosition = result.current.metrics.currentPosition!;

    act(() => result.current.resetWorkout());

    expect(result.current.metrics.status).toBe("idle");
    expect(result.current.metrics.simulating).toBe(true);
    expect(result.current.metrics.currentPosition).toEqual(lastPosition);

    act(() => result.current.startWorkout());
    act(() => vi.advanceTimersByTime(1000));

    expect(
      haversineMeters(
        result.current.metrics.currentPosition!.coords,
        lastPosition.coords,
      ),
    ).toBeLessThan(5);
  });

  it("n'avance pas pendant une pause et reprend d'un seul pas", () => {
    const { result } = renderHook(() => useActiveWorkout());
    act(() => result.current.toggleSimulation());
    act(() => vi.advanceTimersByTime(3000));
    act(() => result.current.pauseWorkout());
    const pausedAt = result.current.metrics.currentPosition!;

    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current.metrics.currentPosition).toEqual(pausedAt);

    act(() => result.current.resumeWorkout());
    act(() => vi.advanceTimersByTime(1000));

    expect(
      haversineMeters(
        result.current.metrics.currentPosition!.coords,
        pausedAt.coords,
      ),
    ).toBeLessThan(5);
  });

  function receiveFix(speed: number | null, longitude = 2.3522): void {
    mockStatus = "tracking";
    mockPosition = {
      coords: [longitude, 48.8566],
      longitude,
      latitude: 48.8566,
      altitude: 35,
      accuracy: 5,
      speed,
      timestamp: Date.now(),
    };
  }

  it("shows a stop rather than the workout average after more than 50 metres", () => {
    const { result, rerender } = renderHook(() => useActiveWorkout());
    act(() => result.current.startWorkout());
    act(() => vi.advanceTimersByTime(1000));
    receiveFix(3);
    rerender();
    for (let step = 1; step <= 15; step++) {
      act(() => vi.advanceTimersByTime(1000));
      receiveFix(3, 2.3522 + (0.0013 * step) / 15);
      rerender();
    }
    expect(result.current.metrics.distanceMeters).toBeGreaterThan(50);
    expect(result.current.metrics.paceMinPerKm).toBe("5:33");

    act(() => vi.advanceTimersByTime(1000));
    receiveFix(0, 2.3535);
    rerender();
    expect(result.current.metrics.paceState).toBe("stopped");
    expect(result.current.metrics.paceMinPerKm).toBe("--:--");
    expect(result.current.metrics.distanceMeters).toBeGreaterThan(50);
  });

  it("expires a fix without another GPS callback and recovers on a fresh fix", () => {
    const { result, rerender } = renderHook(() => useActiveWorkout());
    act(() => result.current.startWorkout());
    act(() => vi.advanceTimersByTime(1000));
    receiveFix(3);
    rerender();
    expect(result.current.metrics.paceMinPerKm).toBe("5:33");
    act(() => vi.advanceTimersByTime(2750));
    expect(result.current.metrics.paceState).toBe("moving");
    act(() => vi.advanceTimersByTime(250));
    expect(result.current.metrics.paceState).toBe("unavailable");
    expect(result.current.metrics.paceMinPerKm).toBe("--:--");
    receiveFix(3);
    rerender();
    expect(result.current.metrics.paceState).toBe("moving");
  });

  it("does not reuse fixes from before starting or resuming", () => {
    receiveFix(3);
    const { result, rerender } = renderHook(() => useActiveWorkout());
    act(() => result.current.startWorkout());
    expect(result.current.metrics.paceState).toBe("unavailable");
    act(() => vi.advanceTimersByTime(250));
    receiveFix(3);
    rerender();
    expect(result.current.metrics.paceState).toBe("moving");
    act(() => result.current.pauseWorkout());
    expect(result.current.metrics.paceState).toBe("paused");
    expect(result.current.metrics.paceMinPerKm).toBe("--:--");
    act(() => vi.advanceTimersByTime(250));
    receiveFix(3);
    rerender();
    act(() => result.current.resumeWorkout());
    expect(result.current.metrics.paceState).toBe("unavailable");
    act(() => vi.advanceTimersByTime(250));
    receiveFix(3);
    rerender();
    expect(result.current.metrics.paceState).toBe("moving");
    act(() => result.current.finishWorkout());
    expect(result.current.metrics.paceState).toBe("inactive");
    expect(result.current.metrics.paceMinPerKm).toBe("--:--");
  });

  it("does not show movement or a stop when the GPS reports an error", () => {
    const { result, rerender } = renderHook(() => useActiveWorkout());
    act(() => result.current.startWorkout());
    act(() => vi.advanceTimersByTime(1000));
    receiveFix(3);
    rerender();
    mockStatus = "waiting";
    mockError = "Signal GPS indisponible pour le moment.";
    rerender();
    expect(result.current.metrics.paceState).toBe("unavailable");
    expect(result.current.metrics.paceMinPerKm).toBe("--:--");
  });

  it("does not declare slow walking an automatic pause", () => {
    const { result, rerender } = renderHook(() => useActiveWorkout());
    act(() => result.current.startWorkout());
    act(() => vi.advanceTimersByTime(1000));
    receiveFix(0.4);
    rerender();
    expect(result.current.metrics.paceState).toBe("moving");
    expect(result.current.metrics.paceMinPerKm).toBe("41:40");
    expect(result.current.metrics.status).toBe("recording");
  });

  it("ne suit le GPS que sur la carte active ou pendant la sortie", () => {
    const tracker = vi.mocked(useGeolocationTracker);
    const { result, rerender } = renderHook(
      ({ active }) => useActiveWorkout(null, active),
      { initialProps: { active: false } },
    );

    expect(tracker.mock.calls.at(-1)?.[0]).toBe(false);

    rerender({ active: true });
    expect(tracker.mock.calls.at(-1)?.[0]).toBe(true);

    act(() => result.current.startWorkout());
    rerender({ active: false });
    expect(tracker.mock.calls.at(-1)?.[0]).toBe(true);

    act(() => result.current.finishWorkout());
    rerender({ active: false });
    expect(tracker.mock.calls.at(-1)?.[0]).toBe(false);
  });

  it("cleans up freshness and workout timers on unmount", () => {
    const { result, unmount } = renderHook(() => useActiveWorkout());
    act(() => result.current.startWorkout());
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("journals stationary and uncertain fixes once under StrictMode", () => {
    const { result, rerender } = renderHook(() => useActiveWorkout(), {
      wrapper: StrictMode,
    });
    act(() => result.current.startWorkout());
    act(() => vi.advanceTimersByTime(1000));
    receiveFix(0);
    rerender();
    rerender();
    act(() => vi.advanceTimersByTime(1000));
    receiveFix(null);
    mockPosition = { ...mockPosition!, accuracy: null };
    rerender();
    const snapshot = result.current.metrics.recordingSnapshot!;
    expect(snapshot.recording.samples).toHaveLength(2);
    expect(snapshot.recording.samples[1].horizontalAccuracyMeters).toBeNull();
    expect(snapshot.distanceMeters).toBe(0);
    act(() => result.current.finishWorkout());
    act(() => vi.advanceTimersByTime(30000));
    expect(result.current.metrics.recordingSnapshot?.endedAtMs).toBe(102000);
    expect(
      result.current.metrics.recordingSnapshot?.recording.activeDurationMs,
    ).toBe(2000);
    act(() => result.current.resetWorkout());
    expect(result.current.metrics.recordingSnapshot).toBeNull();
    expect(result.current.metrics.trackSegments).toEqual([]);
  });

  it("derives active time from actual intervals even if the timer is delayed", () => {
    const { result } = renderHook(() => useActiveWorkout());
    act(() => result.current.startWorkout());
    vi.setSystemTime(110000);
    act(() => vi.advanceTimersByTime(250));
    expect(result.current.metrics.elapsedSeconds).toBe(10);
    act(() => result.current.pauseWorkout());
    act(() => vi.advanceTimersByTime(5000));
    act(() => result.current.finishWorkout());
    expect(
      result.current.metrics.recordingSnapshot?.recording.activeDurationMs,
    ).toBe(10250);
    expect(
      result.current.metrics.recordingSnapshot?.recording.elapsedDurationMs,
    ).toBe(15250);
  });
});
