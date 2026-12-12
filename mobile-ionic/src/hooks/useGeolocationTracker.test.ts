import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { Capacitor } from "@capacitor/core";
import {
  Geolocation,
  type PermissionStatus,
  type Position,
  type WatchPositionCallback,
} from "@capacitor/geolocation";
import {
  BackgroundGeolocation,
  type CallbackError,
  type Location as BackgroundLocation,
} from "@capgo/background-geolocation";
import {
  BACKGROUND_TRACKING_NOTIFICATION,
  backgroundLocationToPosition,
  speedOverWindow,
  useGeolocationTracker,
} from "./useGeolocationTracker";
import { useActiveWorkout } from "../features/recording/useActiveWorkout";
import { loadGeoid } from "../services/geoid";
import {
  LOCATION_NOTICE_EVENT,
  LOCATION_NOTICE_KEY,
  answerLocationNotice,
} from "../services/locationNotice";

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: vi.fn(),
    getPlatform: vi.fn().mockReturnValue("ios"),
  },
}));

vi.mock("@capgo/background-geolocation", () => ({
  BackgroundGeolocation: {
    start: vi.fn(),
    stop: vi.fn().mockResolvedValue(undefined),
    getLocationLog: vi.fn(),
  },
}));

vi.mock("@capacitor/geolocation", () => ({
  Geolocation: {
    checkPermissions: vi.fn(),
    requestPermissions: vi.fn(),
    watchPosition: vi.fn(),
    clearWatch: vi.fn(),
    getCurrentPosition: vi.fn().mockResolvedValue(null),
  },
}));

function createMockPosition(
  coords: Partial<Position["coords"]> & {
    latitude: number;
    longitude: number;
    accuracy: number;
  },
  timestamp = Date.now(),
): Position {
  return {
    timestamp,
    coords: {
      altitude: null,
      altitudeAccuracy: null,
      speed: null,
      heading: null,
      magneticHeading: null,
      trueHeading: null,
      headingAccuracy: null,
      course: null,
      ...coords,
    },
  };
}

describe("useGeolocationTracker hook", () => {
  let watchCallback: WatchPositionCallback | null = null;
  const mockWatchId = "watch-12345";

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Date, "now").mockReturnValue(1800000000000);
    watchCallback = null;

    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    vi.mocked(Geolocation.checkPermissions).mockResolvedValue({
      location: "granted",
      coarseLocation: "granted",
    });
    vi.mocked(Geolocation.requestPermissions).mockResolvedValue({
      location: "granted",
      coarseLocation: "granted",
    });
    vi.mocked(Geolocation.watchPosition).mockImplementation(
      async (_options, callback) => {
        watchCallback = callback;
        return mockWatchId;
      },
    );
    vi.mocked(Geolocation.clearWatch).mockResolvedValue();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("replays Android fixes collected while locked before the next live fix", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValueOnce("android");
    vi.mocked(BackgroundGeolocation.start).mockResolvedValueOnce(undefined);
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");
    const onPosition = vi.fn();
    const start = Date.now();
    renderHook(() => useGeolocationTracker(true, onPosition, undefined, true));
    await waitFor(() => expect(watchCallback).not.toBeNull());

    vi.spyOn(Date, "now").mockReturnValue(start + 3000);
    vi.mocked(BackgroundGeolocation.getLocationLog).mockResolvedValue({
      entries: [
        {
          id: 1,
          time: start + 1000,
          latitude: 48,
          longitude: 2,
          accuracy: 5,
          altitude: null,
          bearing: null,
          speed: null,
          altitudeAccuracy: null,
          simulated: false,
        },
      ],
    });
    const changeVisibility = (state: DocumentVisibilityState) => {
      visibility.mockReturnValue(state);
      document.dispatchEvent(new Event("visibilitychange"));
    };
    act(() => {
      changeVisibility("hidden");
      changeVisibility("visible");
      watchCallback?.(
        createMockPosition(
          { latitude: 48.001, longitude: 2, accuracy: 5 },
          start + 2000,
        ),
      );
    });

    await waitFor(() =>
      expect(onPosition.mock.calls.map(([point]) => point.timestamp)).toEqual([
        start + 1000,
        start + 2000,
      ]),
    );
  });

  it("should remain idle and not register watchPosition when enabled is false", () => {
    const { result } = renderHook(() => useGeolocationTracker(false));

    expect(result.current.status).toBe("idle");
    expect(result.current.position).toBeNull();
    expect(result.current.error).toBeNull();
    expect(Geolocation.watchPosition).not.toHaveBeenCalled();
  });

  it("ramène l'altitude Android au niveau de la mer", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    const { result } = renderHook(() => useGeolocationTracker(true));
    await waitFor(() => expect(watchCallback).not.toBeNull());
    await loadGeoid();
    act(() => {
      watchCallback?.(
        createMockPosition(
          { latitude: 48.85, longitude: 2.35, accuracy: 5, altitude: 200 },
          1700000000000,
        ),
      );
    });
    expect(result.current.position?.altitude).toBeCloseTo(154, 0);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("ios");
  });

  it("should start GPS tracking and handle successful positions with extended fields", async () => {
    const { result } = renderHook(() => useGeolocationTracker(true));

    expect(result.current.status).toBe("waiting");

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalledWith(
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 0,
          interval: 1000,
          minimumUpdateInterval: 1000,
          enableLocationFallback: true,
        },
        expect.any(Function),
      );
    });

    // Émission d'une première mise à jour GPS avec données étendues
    const mockGpsData1 = createMockPosition(
      {
        latitude: 48.8566,
        longitude: 2.3522,
        altitude: 35.5,
        speed: 2.8,
        accuracy: 4.2,
        heading: 180,
        altitudeAccuracy: 1.5,
      },
      1700000000000,
    );

    act(() => {
      watchCallback?.(mockGpsData1);
    });

    expect(result.current.status).toBe("tracking");
    expect(result.current.error).toBeNull();
    expect(result.current.position).toEqual({
      coords: [2.3522, 48.8566],
      latitude: 48.8566,
      longitude: 2.3522,
      altitude: 35.5,
      speed: 2.8,
      speedSource: "native",
      accuracy: 4.2,
      heading: 180,
      altitudeAccuracy: 1.5,
      timestamp: 1700000000000,
    });

    // Émission continue d'une seconde mise à jour GPS
    const mockGpsData2 = createMockPosition(
      {
        latitude: 48.857,
        longitude: 2.353,
        altitude: 38.0,
        speed: 3.5,
        accuracy: 3.1,
        heading: 90,
        altitudeAccuracy: 1.2,
      },
      1700000005000,
    );

    act(() => {
      watchCallback?.(mockGpsData2);
    });

    expect(result.current.position?.latitude).toBe(48.857);
    expect(result.current.position?.longitude).toBe(2.353);
    expect(result.current.position?.altitude).toBe(38.0);
    expect(result.current.position?.speed).toBe(3.5);
    expect(result.current.position?.accuracy).toBe(3.1);
    expect(result.current.position?.timestamp).toBe(1700000005000);
  });

  it("should stop GPS tracking and call clearWatch when enabled transitions to false", async () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useGeolocationTracker(enabled),
      {
        initialProps: { enabled: true },
      },
    );

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    // Désactivation du suivi (fin de quête)
    rerender({ enabled: false });

    await waitFor(() => {
      expect(Geolocation.clearWatch).toHaveBeenCalledWith({ id: mockWatchId });
    });
    expect(result.current.status).toBe("idle");
  });

  it("should clean up and call clearWatch when component unmounts", async () => {
    const { unmount } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    unmount();

    expect(Geolocation.clearWatch).toHaveBeenCalledWith({ id: mockWatchId });
  });

  it("should handle native platform permission request and deny if refused", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Geolocation.requestPermissions).mockResolvedValue({
      location: "denied",
      coarseLocation: "denied",
    });

    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.requestPermissions).toHaveBeenCalled();
      expect(result.current.status).toBe("denied");
      expect(result.current.error).toBe("Permission de localisation refusée.");
    });

    expect(Geolocation.watchPosition).not.toHaveBeenCalled();
  });

  it("explique l’usage de la position avant la première demande Android", async () => {
    localStorage.removeItem(LOCATION_NOTICE_KEY);
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Geolocation.checkPermissions).mockResolvedValue({
      location: "prompt",
      coarseLocation: "prompt",
    });
    const shown = vi.fn();
    window.addEventListener(LOCATION_NOTICE_EVENT, shown);

    const { result, unmount } = renderHook(() => useGeolocationTracker(true));
    await waitFor(() => expect(shown).toHaveBeenCalledTimes(1));
    expect(Geolocation.requestPermissions).not.toHaveBeenCalled();

    act(() => answerLocationNotice(false));
    await waitFor(() => {
      expect(result.current.status).toBe("denied");
      expect(result.current.error).toBe("Localisation non autorisée.");
    });
    expect(Geolocation.requestPermissions).not.toHaveBeenCalled();
    unmount();

    renderHook(() => useGeolocationTracker(true));
    await waitFor(() => expect(shown).toHaveBeenCalledTimes(2));
    act(() => answerLocationNotice(true));
    await waitFor(() =>
      expect(Geolocation.requestPermissions).toHaveBeenCalled(),
    );
    expect(localStorage.getItem(LOCATION_NOTICE_KEY)).toBe("accepted");

    window.removeEventListener(LOCATION_NOTICE_EVENT, shown);
    localStorage.removeItem(LOCATION_NOTICE_KEY);
  });

  it("should handle checkPermissions returning denied on web", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    vi.mocked(Geolocation.checkPermissions).mockResolvedValue({
      location: "denied",
      coarseLocation: "denied",
    });

    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(result.current.status).toBe("denied");
      expect(result.current.error).toBe("Permission de localisation refusée.");
    });

    expect(Geolocation.watchPosition).not.toHaveBeenCalled();
  });

  it("should handle GPS watch errors gracefully", async () => {
    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    act(() => {
      watchCallback?.(null, new Error("GPS connection lost"));
    });

    expect(result.current.error).toBe(
      "Signal GPS indisponible pour le moment.",
    );
  });

  it("should detect permission denied error during watchPosition callback", async () => {
    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    act(() => {
      watchCallback?.(null, {
        code: 1,
        message: "User denied Geolocation",
      });
    });

    expect(result.current.status).toBe("denied");
    expect(result.current.error).toBe("Permission de localisation refusée.");
  });

  it("should cleanly handle GPS positions with null altitude and null speed (2D fix)", async () => {
    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    act(() => {
      watchCallback?.(
        createMockPosition(
          {
            latitude: 48.85,
            longitude: 2.35,
            altitude: null,
            speed: null,
            accuracy: 12,
          },
          1700000000000,
        ),
      );
    });

    expect(result.current.status).toBe("tracking");
    expect(result.current.position?.altitude).toBeNull();
    expect(result.current.position?.speed).toBeNull();
    expect(result.current.position?.accuracy).toBe(12);
  });

  it("should transition status back to 'waiting' when GPS signal is lost after active tracking", async () => {
    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    // Émettre d'abord un fix GPS valide
    act(() => {
      watchCallback?.(
        createMockPosition({
          latitude: 48.8566,
          longitude: 2.3522,
          accuracy: 5,
        }),
      );
    });

    expect(result.current.status).toBe("tracking");
    expect(result.current.error).toBeNull();

    // Perte soudaine du signal satellite
    act(() => {
      watchCallback?.(null, new Error("Location timeout / satellite lost"));
    });

    expect(result.current.status).toBe("waiting");
    expect(result.current.error).toBe(
      "Signal GPS indisponible pour le moment.",
    );
  });

  it("should abort without calling watchPosition if unmounted while checking permissions", async () => {
    let resolvePerm: ((val: PermissionStatus) => void) | undefined;
    vi.mocked(Geolocation.checkPermissions).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePerm = resolve;
        }),
    );

    const { unmount } = renderHook(() => useGeolocationTracker(true));

    // Démonter pendant que la permission est en cours de résolution
    unmount();

    // Résoudre la permission après le démontage
    const cb = resolvePerm as ((val: PermissionStatus) => void) | undefined;
    cb?.({ location: "granted", coarseLocation: "granted" });

    await Promise.resolve();

    expect(Geolocation.watchPosition).not.toHaveBeenCalled();
  });

  it("should proceed to watchPosition on web when checkPermissions returns prompt", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    vi.mocked(Geolocation.checkPermissions).mockResolvedValue({
      location: "prompt",
      coarseLocation: "prompt",
    });

    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    expect(result.current.status).toBe("waiting");
    expect(result.current.error).toBeNull();
  });

  it("should proceed on native platform when coarseLocation is granted (approximate location)", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Geolocation.requestPermissions).mockResolvedValue({
      location: "prompt",
      coarseLocation: "granted",
    });

    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    expect(result.current.status).toBe("waiting");
  });

  it("should reject corrupted coordinates (NaN or out of bounds) and remain in waiting state", async () => {
    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    // Émettre des coordonnées aberrantes (lat > 90)
    act(() => {
      watchCallback?.(
        createMockPosition({
          latitude: 999.0,
          longitude: 2.35,
          accuracy: 5,
        }),
      );
    });

    expect(result.current.status).toBe("waiting");
    expect(result.current.error).toBe("Coordonnées GPS reçues invalides.");
    expect(result.current.position).toBeNull();
  });

  it("should preserve unknown speed and accuracy as null", async () => {
    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    act(() => {
      watchCallback?.(
        createMockPosition({
          latitude: 48.85,
          longitude: 2.35,
          speed: -1,
          accuracy: -5,
        }),
      );
    });

    expect(result.current.status).toBe("tracking");
    expect(result.current.position?.speed).toBeNull();
    expect(result.current.position?.accuracy).toBeNull();
  });

  it("should detect permission denial when watchError is a raw string", async () => {
    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    act(() => {
      watchCallback?.(
        null,
        "User denied Geolocation access" as unknown as Error,
      );
    });

    expect(result.current.status).toBe("denied");
    expect(result.current.error).toBe("Permission de localisation refusée.");
  });

  it("should classify startup non-permission errors as waiting instead of denied", async () => {
    vi.mocked(Geolocation.watchPosition).mockRejectedValueOnce(
      new Error("Location services unavailable / sensor disabled"),
    );

    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(result.current.status).toBe("waiting");
      expect(result.current.error).toBe(
        "Impossible d'accéder à la position GPS.",
      );
    });
  });

  it("should display a dedicated message when location services are not enabled on device", async () => {
    vi.mocked(Geolocation.watchPosition).mockRejectedValueOnce(
      new Error("Location services are not enabled."),
    );

    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(result.current.status).toBe("waiting");
      expect(result.current.error).toBe(
        "Active la localisation (GPS) sur ton appareil.",
      );
    });
  });

  it("should detect permission denial when error mentions missing manifest permissions", async () => {
    vi.mocked(Geolocation.watchPosition).mockRejectedValueOnce(
      new Error(
        "Location permissions are not declared in manifest. Make sure at least ACCESS_COARSE_LOCATION is declared in AndroidManifest.xml",
      ),
    );

    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(result.current.status).toBe("denied");
      expect(result.current.error).toBe("Permission de localisation refusée.");
    });
  });

  it("ignore un speed natif à 0 quand le téléphone marche (écran allumé ou éteint)", async () => {
    const { result } = renderHook(() => useGeolocationTracker(true));
    await waitFor(() => expect(watchCallback).not.toBeNull());
    // Le téléphone rapporte 0 à chaque point alors qu'on avance d'environ 1,3 m/s.
    const fixes = [0, 1, 2, 3, 4].map((i) => ({
      latitude: 49.8941,
      longitude: 2.2958 + (i * 1.3) / 74_500,
      time: 1700000000000 + i * 1000,
    }));
    for (const fix of fixes) {
      act(() =>
        watchCallback?.(
          createMockPosition(
            {
              latitude: fix.latitude,
              longitude: fix.longitude,
              speed: 0,
              accuracy: 10,
            },
            fix.time,
          ),
        ),
      );
    }
    expect(result.current.position?.speedSource).toBe("derived");
    expect(result.current.position?.speed).toBeGreaterThan(1);
    expect(result.current.position?.speed).toBeLessThan(1.7);
  });

  it("should calculate derived speed when coords.speed is null on mobile browser", async () => {
    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    // Fix 1 à t=1000s
    act(() => {
      watchCallback?.(
        createMockPosition(
          {
            latitude: 48.8566,
            longitude: 2.3522,
            speed: null,
            accuracy: 3,
          },
          1700000000000,
        ),
      );
    });
    expect(result.current.position?.speed).toBeNull();

    // Fix 2 à t=1002s (déplacement de ~11.1 m en 2 secondes -> ~5.5 m/s)
    act(() => {
      watchCallback?.(
        createMockPosition(
          {
            latitude: 48.8567, // +0.0001 deg lat ~= 11.12m
            longitude: 2.3522,
            speed: null,
            accuracy: 3,
          },
          1700000002000,
        ),
      );
    });

    expect(result.current.position?.speed).not.toBeNull();
    expect(result.current.position?.speed).toBeGreaterThan(4.5);
    expect(result.current.position?.speed).toBeLessThan(6.5);
    expect(result.current.position?.speedSource).toBe("derived");
  });

  it("should consider speed as 0 when GPS displacement is within jitter threshold", async () => {
    const { result } = renderHook(() => useGeolocationTracker(true));

    await waitFor(() => {
      expect(Geolocation.watchPosition).toHaveBeenCalled();
    });

    // Fix 1
    act(() => {
      watchCallback?.(
        createMockPosition(
          {
            latitude: 48.8566,
            longitude: 2.3522,
            speed: null,
            accuracy: 8,
          },
          1700000000000,
        ),
      );
    });

    // Fix 2 : micro-déplacement insignifiant (0.000005 deg ~= 0.5m)
    act(() => {
      watchCallback?.(
        createMockPosition(
          {
            latitude: 48.856605,
            longitude: 2.3522,
            speed: null,
            accuracy: 8,
          },
          1700000002000,
        ),
      );
    });

    expect(result.current.position?.speed).toBe(0);
  });

  it.each([0, NaN, Infinity, 1800000000001, 1699999999999, 1700000000000])(
    "ignores invalid, future, duplicate or reversed timestamp %s",
    async (timestamp) => {
      const { result } = renderHook(() => useGeolocationTracker(true));
      await waitFor(() => expect(watchCallback).not.toBeNull());
      act(() =>
        watchCallback?.(
          createMockPosition(
            { latitude: 48, longitude: 2, accuracy: 0, speed: 3.125 },
            1700000000000,
          ),
        ),
      );
      const previous = result.current.position;
      expect(previous?.speed).toBe(3.125);
      expect(previous?.speedSource).toBe("native");
      expect(previous?.accuracy).toBe(0);
      act(() =>
        watchCallback?.(
          createMockPosition(
            { latitude: 49, longitude: 3, accuracy: 5 },
            timestamp,
          ),
        ),
      );
      expect(result.current.position).toBe(previous);
    },
  );

  it.each(["gap", "error"])(
    "does not derive speed across a GPS %s",
    async (kind) => {
      const { result } = renderHook(() => useGeolocationTracker(true));
      await waitFor(() => expect(watchCallback).not.toBeNull());
      act(() =>
        watchCallback?.(
          createMockPosition(
            { latitude: 48, longitude: 2, accuracy: 5 },
            1700000000000,
          ),
        ),
      );
      if (kind === "error") act(() => watchCallback?.(null, new Error("lost")));
      act(() =>
        watchCallback?.(
          createMockPosition(
            { latitude: 48.0001, longitude: 2, accuracy: 5 },
            1700000000000 + (kind === "gap" ? 5001 : 1000),
          ),
        ),
      );
      expect(result.current.position?.speed).toBeNull();
      expect(result.current.position?.speedSource).toBeNull();
    },
  );
});

describe("suivi en arrière-plan pendant une sortie", () => {
  type BackgroundCallback = (
    location?: BackgroundLocation,
    error?: CallbackError,
  ) => void;
  let backgroundCallback: BackgroundCallback | null = null;

  const location = (
    overrides: Partial<BackgroundLocation> = {},
  ): BackgroundLocation => ({
    latitude: 49.8941,
    longitude: 2.2958,
    accuracy: 6,
    altitude: 31,
    altitudeAccuracy: 4,
    simulated: false,
    bearing: 90,
    speed: 3.2,
    time: 1800000000000,
    ...overrides,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Date, "now").mockReturnValue(1800000000500);
    backgroundCallback = null;
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Geolocation.requestPermissions).mockResolvedValue({
      location: "granted",
      coarseLocation: "granted",
    });
    vi.mocked(Geolocation.watchPosition).mockResolvedValue("watch-1");
    vi.mocked(Geolocation.clearWatch).mockResolvedValue(undefined);
    vi.mocked(BackgroundGeolocation.start).mockImplementation(
      async (_options, callback) => {
        backgroundCallback = callback;
      },
    );
    vi.mocked(BackgroundGeolocation.stop).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("garde le suivi classique à l’écran et passe le relais au service quand l’app est masquée", async () => {
    const onPosition = vi.fn();
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("visible");
    const { result, unmount } = renderHook(() =>
      useGeolocationTracker(true, onPosition, undefined, true),
    );

    await waitFor(() => expect(BackgroundGeolocation.start).toHaveBeenCalled());
    expect(
      vi.mocked(BackgroundGeolocation.start).mock.calls[0][0],
    ).toMatchObject({
      ...BACKGROUND_TRACKING_NOTIFICATION,
      requestPermissions: true,
      stale: false,
      networkFallback: true,
    });
    const foregroundCallback = vi.mocked(Geolocation.watchPosition).mock
      .calls[0][1];
    act(() =>
      foregroundCallback(
        backgroundLocationToPosition(
          location({ time: 1799999999900 }),
          Date.now(),
        ),
      ),
    );
    expect(onPosition).toHaveBeenCalledTimes(1);
    // Écran verrouillé : la page reste « visible », mais le point du service est pris.
    act(() => backgroundCallback?.(location()));
    expect(onPosition).toHaveBeenCalledTimes(2);

    visibility.mockReturnValue("hidden");
    act(() => backgroundCallback?.(location({ time: 1800000000050 })));
    expect(onPosition).toHaveBeenCalledTimes(3);
    expect(result.current.status).toBe("tracking");
    expect(onPosition).toHaveBeenCalledWith(
      expect.objectContaining({
        latitude: 49.8941,
        longitude: 2.2958,
        accuracy: 6,
      }),
    );
    act(() =>
      foregroundCallback(
        backgroundLocationToPosition(
          location({ time: 1800000000100 }),
          Date.now(),
        ),
      ),
    );
    expect(onPosition).toHaveBeenCalledTimes(3);
    visibility.mockReturnValue("visible");
    act(() =>
      foregroundCallback(
        backgroundLocationToPosition(
          location({ time: 1800000000100 }),
          Date.now(),
        ),
      ),
    );
    expect(onPosition).toHaveBeenCalledTimes(4);

    unmount();
    expect(BackgroundGeolocation.stop).toHaveBeenCalled();
  });

  it("journalise un point natif en avance de 220 ms et reprend au premier plan sans doublon", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("visible");
    const { result } = renderHook(() => useActiveWorkout());
    await waitFor(() => expect(Geolocation.watchPosition).toHaveBeenCalled());
    act(() => result.current.startWorkout());
    await waitFor(() => expect(BackgroundGeolocation.start).toHaveBeenCalled());
    const foregroundCallback = vi
      .mocked(Geolocation.watchPosition)
      .mock.calls.at(-1)![1];
    const foreground = (time: number) =>
      foregroundCallback(
        backgroundLocationToPosition(location({ time }), Date.now()),
      );

    vi.mocked(Date.now).mockReturnValue(1800000001000);
    act(() => foreground(1800000001000));

    visibility.mockReturnValue("hidden");
    vi.mocked(Date.now).mockReturnValue(1800000002000);
    act(() => backgroundCallback?.(location({ time: 1800000002220 })));
    expect(
      result.current.metrics.recordingSnapshot?.recording.samples.map(
        (sample) => sample.timestampMs,
      ),
    ).toEqual([1800000001000, 1800000002000]);

    vi.mocked(Date.now).mockReturnValue(1800000002100);
    act(() => {
      backgroundCallback?.(location({ time: 1800000002220 }));
      backgroundCallback?.(location({ time: 1800000002210 }));
      backgroundCallback?.(location({ time: 1800000002299.5 }));
      backgroundCallback?.(location({ time: 1800000003000 }));
    });

    visibility.mockReturnValue("visible");
    vi.mocked(Date.now).mockReturnValue(1800000002300);
    act(() => {
      foreground(1800000002220);
      foreground(1800000002100);
    });
    expect(
      result.current.metrics.recordingSnapshot?.recording.samples.map(
        (sample) => sample.timestampMs,
      ),
    ).toEqual([1800000001000, 1800000002000, 1800000002100]);
  });

  it("dans le navigateur, garde le suivi classique même pendant une sortie", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    vi.mocked(Geolocation.checkPermissions).mockResolvedValue({
      location: "granted",
      coarseLocation: "granted",
    });
    renderHook(() => useGeolocationTracker(true, vi.fn(), undefined, true));

    await waitFor(() => expect(Geolocation.watchPosition).toHaveBeenCalled());
    expect(BackgroundGeolocation.start).not.toHaveBeenCalled();
  });

  it("revient au suivi classique à la fin de la sortie", async () => {
    const { rerender } = renderHook(
      ({ background }) =>
        useGeolocationTracker(true, vi.fn(), undefined, background),
      { initialProps: { background: true } },
    );
    await waitFor(() => expect(BackgroundGeolocation.start).toHaveBeenCalled());

    rerender({ background: false });

    await waitFor(() => expect(Geolocation.watchPosition).toHaveBeenCalled());
    expect(BackgroundGeolocation.stop).toHaveBeenCalled();
  });

  it("permission refusée par le service : statut « refusé »", async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { result } = renderHook(() =>
      useGeolocationTracker(true, vi.fn(), undefined, true),
    );
    await waitFor(() => expect(BackgroundGeolocation.start).toHaveBeenCalled());

    const denied = Object.assign(new Error("User denied location permission"), {
      code: "NOT_AUTHORIZED",
    });
    act(() => backgroundCallback?.(undefined, denied));

    expect(result.current.status).toBe("denied");
    expect(result.current.error).toBe("Permission de localisation refusée.");
  });

  it("« Réessayer » relance la demande de position", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    vi.mocked(Geolocation.checkPermissions).mockResolvedValue({
      location: "granted",
      coarseLocation: "granted",
    });
    const { result } = renderHook(() => useGeolocationTracker(true));
    await waitFor(() =>
      expect(Geolocation.watchPosition).toHaveBeenCalledTimes(1),
    );

    act(() => result.current.retry());

    await waitFor(() =>
      expect(Geolocation.watchPosition).toHaveBeenCalledTimes(2),
    );
  });

  it("convertit une position du service, avec l'heure de réception à défaut", () => {
    expect(
      backgroundLocationToPosition(location({ time: null }), 42),
    ).toMatchObject({
      timestamp: 42,
      coords: { latitude: 49.8941, speed: 3.2, heading: 90, course: null },
    });
  });
});

describe("speedOverWindow", () => {
  const start: [number, number] = [2.2958, 49.8941];
  // À cette latitude, un degré de longitude ≈ 74 500 m.
  const eastOf = (meters: number): [number, number] => [
    start[0] + meters / 74_500,
    start[1],
  ];

  it("donne une vitesse de marche après 3 s, là où un pas d'une seconde reste sous le bruit", () => {
    const history = [{ coords: start, timestamp: 0, accuracy: 4 }];
    // 1,3 m/s pendant 3,5 s : 4,55 m, au-dessus du bruit (2 m).
    const speed = speedOverWindow(history, eastOf(4.55), 3500, 4);
    expect(speed).toBeGreaterThan(1.1);
    expect(speed).toBeLessThan(1.5);
  });

  it("renvoie 0 à l'arrêt, dans le bruit GPS", () => {
    const history = [{ coords: start, timestamp: 0, accuracy: 4 }];
    expect(speedOverWindow(history, eastOf(1), 4000, 4)).toBe(0);
  });

  it("ne calcule rien sans mesure entre 3 et 6 s", () => {
    const history = [{ coords: start, timestamp: 0, accuracy: 4 }];
    expect(speedOverWindow(history, eastOf(5), 1000, 4)).toBeNull();
    expect(speedOverWindow(history, eastOf(5), 7000, 4)).toBeNull();
  });
});
