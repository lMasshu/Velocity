import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Geolocation, type Position } from "@capacitor/geolocation";
import {
  BackgroundGeolocation,
  type Location as BackgroundLocation,
} from "@capgo/background-geolocation";
import { haversineMeters, type LngLat } from "../services/geo";
import { ellipsoidToSeaLevelMeters, loadGeoid } from "../services/geoid";
import { requestLocationNotice } from "../services/locationNotice";

export interface TrackedPosition {
  coords: LngLat;
  latitude: number;
  longitude: number;
  altitude: number | null; // en mètres
  speed: number | null; // en m/s
  speedSource?: "native" | "derived" | null;
  accuracy: number | null; // en mètres, null si inconnue
  heading?: number | null;
  altitudeAccuracy?: number | null;
  timestamp: number;
}

export type GeolocationStatus = "idle" | "waiting" | "tracking" | "denied";

interface GeolocationTracker {
  position: TrackedPosition | null;
  status: GeolocationStatus;
  error: string | null;
  resetSpeedHistory: () => void;
  /** Relance la demande de position (ex. après avoir accordé la permission dans les réglages). */
  retry: () => void;
}

/** Notification Android affichée tant qu'une sortie est suivie écran éteint. */
export const BACKGROUND_TRACKING_NOTIFICATION = {
  backgroundTitle: "Velocity — sortie en cours",
  backgroundMessage:
    "Ta position est enregistrée pendant ta sortie, même écran éteint.",
};

const MAX_BACKGROUND_CLOCK_LEAD_MS = 500;

/** iOS donne déjà l'altitude au-dessus du niveau de la mer, Android non. */
function altitudeIsEllipsoidal(): boolean {
  if (Capacitor.isNativePlatform())
    return Capacitor.getPlatform() === "android";
  return (
    typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent)
  );
}

/** Position du suivi en arrière-plan, convertie au format du plugin Geolocation. */
export function backgroundLocationToPosition(
  location: BackgroundLocation,
  receivedAtMs: number,
): Position {
  return {
    timestamp: location.time ?? receivedAtMs,
    coords: {
      latitude: location.latitude,
      longitude: location.longitude,
      accuracy: location.accuracy,
      altitude: location.altitude,
      altitudeAccuracy: location.altitudeAccuracy,
      speed: location.speed,
      heading: location.bearing,
      // Non fournis par le suivi en arrière-plan.
      magneticHeading: null,
      trueHeading: null,
      headingAccuracy: null,
      course: null,
    },
  };
}

/** Fenêtre de calcul de la vitesse quand le téléphone ne la fournit pas. */
const SPEED_WINDOW_MIN_MS = 3000;
const SPEED_WINDOW_MAX_MS = 6000;

interface SpeedFix {
  coords: LngLat;
  timestamp: number;
  accuracy: number;
}

/** Au-delà de 5 s sans point, c'est une coupure GPS : rien ne se mesure à travers. */
export function continuousSpeedHistory(
  history: SpeedFix[],
  timestamp: number,
): SpeedFix[] {
  const last = history[history.length - 1];
  return last !== undefined && timestamp - last.timestamp <= 5000
    ? history
    : [];
}

/** Bruit de position mesuré à l'arrêt sur 3 à 6 s : jusqu'à environ 3 m, précision annoncée de 10 m. */
const SPEED_NOISE_FLOOR_M = 3;

/**
 * Vitesse (m/s) entre une mesure actuelle et la plus ancienne mesure datée de 3 à 6 s.
 * Une base de 3 à 6 s laisse la marche (1,3 m/s) dépasser le bruit GPS ; l'arrêt reste à 0.
 * Renvoie null sans historique suffisant.
 */
export function speedOverWindow(
  history: SpeedFix[],
  coords: LngLat,
  timestamp: number,
  accuracy: number,
): number | null {
  // L'historique est chronologique : la première mesure dans la fenêtre est la plus ancienne.
  const anchor = history.find((fix) => {
    const age = timestamp - fix.timestamp;
    return age >= SPEED_WINDOW_MIN_MS && age <= SPEED_WINDOW_MAX_MS;
  });
  if (!anchor) return null;
  const seconds = (timestamp - anchor.timestamp) / 1000;
  const meters = haversineMeters(coords, anchor.coords);
  const floor = Math.max(
    SPEED_NOISE_FLOOR_M,
    Math.max(anchor.accuracy, accuracy) * 0.25,
  );
  return meters <= floor ? 0 : meters / seconds;
}

export const GPS_TRACKING_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 10000,
  maximumAge: 0,
  interval: 1000, // Demande une mise à jour toutes les secondes sur Android
  minimumUpdateInterval: 1000, // Autorise une mise à jour dès 1 seconde sur Android
  enableLocationFallback: true, // Bascule automatique vers LocationManager
};

/**
 * Suit la position GPS de l'appareil tant que `enabled` vaut true.
 * Dans le navigateur, le plugin Capacitor s'appuie sur la géolocalisation
 * du navigateur (localhost ou HTTPS obligatoire).
 * Avec `background` (sortie en cours) sur téléphone, le suivi passe par un service Android
 * au premier plan, avec notification : il continue écran éteint ou appli en arrière-plan.
 */
export function useGeolocationTracker(
  enabled: boolean,
  onPosition?: (position: TrackedPosition) => void,
  onSignalLost?: () => void,
  background = false,
): GeolocationTracker {
  const listeners = useRef({ onPosition, onSignalLost });
  listeners.current = { onPosition, onSignalLost };
  const [position, setPosition] = useState<TrackedPosition | null>(null);
  const [status, setStatus] = useState<GeolocationStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Seul un téléphone change de mode de suivi pendant une sortie : dans le navigateur,
  // démarrer une sortie ne relance pas le suivi (aucune position perdue).
  const backgroundActive = background && Capacitor.isNativePlatform();

  const lastFixRef = useRef<{
    coords: LngLat;
    timestamp: number;
    speed: number | null;
  } | null>(null);
  const lastTimestampRef = useRef(0);
  const lastBackgroundTimestampRef = useRef(0);
  const speedEpochRef = useRef(0);
  const speedWindowRef = useRef<SpeedFix[]>([]);
  const resetSpeedHistory = useCallback((): void => {
    lastFixRef.current = null;
    speedWindowRef.current = [];
    speedEpochRef.current = Date.now();
  }, []);

  useEffect(() => {
    if (!enabled) {
      setStatus("idle");
      setError(null);
      lastFixRef.current = null;
      speedWindowRef.current = [];
      lastTimestampRef.current = 0;
      lastBackgroundTimestampRef.current = 0;
      return;
    }

    let cancelled = false;
    let watchId: string | null = null;
    let backgroundStarted = false;

    const recoverAndroidFixes =
      backgroundActive && Capacitor.getPlatform() === "android";
    const trackingStartedAt = Date.now();
    let hiddenSince: number | null = null;
    let replaying = false;
    const pendingFixes: Position[] = [];
    // Grille du géoïde chargée à part ; d'ici là (quelques ms), l'altitude reste inconnue.
    if (altitudeIsEllipsoidal()) void loadGeoid();

    const handleValidPosition = (
      nextPosition: Position,
      backgroundReceivedAtMs?: number,
    ) => {
      const coords = nextPosition.coords;
      if (
        !coords ||
        typeof coords.latitude !== "number" ||
        typeof coords.longitude !== "number" ||
        !Number.isFinite(coords.latitude) ||
        !Number.isFinite(coords.longitude) ||
        Math.abs(coords.latitude) > 90 ||
        Math.abs(coords.longitude) > 180
      ) {
        setStatus("waiting");
        setError("Coordonnées GPS reçues invalides.");
        return;
      }

      const accuracy =
        typeof coords.accuracy === "number" &&
        Number.isFinite(coords.accuracy) &&
        coords.accuracy >= 0
          ? coords.accuracy
          : null;

      // Android mesure l'altitude au-dessus de l'ellipsoïde : la ramener au niveau
      // de la mer, comme Strava et les cartes (environ 45 m de moins en France).
      const altitude =
        typeof coords.altitude === "number" && Number.isFinite(coords.altitude)
          ? altitudeIsEllipsoidal()
            ? ellipsoidToSeaLevelMeters(
                coords.latitude,
                coords.longitude,
                coords.altitude,
              )
            : coords.altitude
          : null;

      const sourceTimestamp = nextPosition.timestamp;
      if (
        !Number.isSafeInteger(sourceTimestamp) ||
        sourceTimestamp <= 0 ||
        sourceTimestamp === lastBackgroundTimestampRef.current
      )
        return;

      let timestamp = sourceTimestamp;
      if (backgroundReceivedAtMs !== undefined) {
        // Garder l'ordre natif même si un point est ramené à l'heure de réception.
        if (
          sourceTimestamp < lastBackgroundTimestampRef.current ||
          sourceTimestamp - backgroundReceivedAtMs >
            MAX_BACKGROUND_CLOCK_LEAD_MS
        )
          return;
        timestamp = Math.min(sourceTimestamp, backgroundReceivedAtMs);
      }

      if (timestamp > Date.now() || timestamp <= lastTimestampRef.current)
        return;
      if (backgroundReceivedAtMs !== undefined)
        lastBackgroundTimestampRef.current = sourceTimestamp;
      lastTimestampRef.current = timestamp;

      // Calcul ou fiabilisation de la vitesse (fallback dérivé si coords.speed est null sur mobile)
      let speed: number | null = null;
      let speedSource: "native" | "derived" | null = null;
      const nativeSpeed =
        typeof coords.speed === "number" &&
        Number.isFinite(coords.speed) &&
        coords.speed >= 0
          ? coords.speed
          : null;
      // Le téléphone (écran allumé comme éteint) rapporte souvent 0 faute de mesure :
      // un 0 natif ne prime pas sur un déplacement mesuré sur la fenêtre.
      const windowSpeed =
        accuracy !== null && accuracy <= 25
          ? speedOverWindow(
              continuousSpeedHistory(speedWindowRef.current, timestamp),
              [coords.longitude, coords.latitude],
              timestamp,
              accuracy,
            )
          : null;
      if (nativeSpeed !== null && nativeSpeed > 0) {
        speed = nativeSpeed;
        speedSource = "native";
      } else if (windowSpeed !== null) {
        speed = windowSpeed;
        speedSource = "derived";
      } else if (nativeSpeed !== null) {
        speed = nativeSpeed;
        speedSource = "native";
      } else if (accuracy !== null && accuracy <= 25) {
        if (lastFixRef.current) {
          // Pas encore 3 s d'historique : estimation sur le dernier intervalle.
          const prev = lastFixRef.current;
          const deltaSeconds = (timestamp - prev.timestamp) / 1000;

          if (deltaSeconds >= 0.5 && deltaSeconds <= 5) {
            const deltaMeters = haversineMeters(
              [coords.longitude, coords.latitude],
              prev.coords,
            );

            // Seuil anti-bruit GPS : si déplacement sous l'imprécision, vitesse nulle
            if (
              deltaMeters < 1.5 ||
              (deltaMeters < accuracy * 0.25 && deltaMeters < 3.0)
            ) {
              speed = 0;
            } else {
              const instantSpeed = deltaMeters / deltaSeconds;
              // Rejeter les téléportations absurdes (> 45 m/s = 162 km/h)
              if (instantSpeed <= 45) {
                if (typeof prev.speed === "number" && prev.speed >= 0) {
                  speed = Number(0.6 * instantSpeed + 0.4 * prev.speed);
                } else {
                  speed = instantSpeed;
                }
              }
            }
          }
          if (speed !== null) speedSource = "derived";
        }
      }

      lastFixRef.current = {
        coords: [coords.longitude, coords.latitude],
        timestamp,
        speed,
      };
      if (
        accuracy === null ||
        accuracy > 25 ||
        timestamp <= speedEpochRef.current
      )
        lastFixRef.current = null;
      if (
        accuracy !== null &&
        accuracy <= 25 &&
        timestamp > speedEpochRef.current
      ) {
        const kept = continuousSpeedHistory(speedWindowRef.current, timestamp);
        speedWindowRef.current = [
          ...kept.filter(
            (fix) => timestamp - fix.timestamp < SPEED_WINDOW_MAX_MS,
          ),
          {
            coords: [coords.longitude, coords.latitude],
            timestamp,
            accuracy,
          },
        ];
      }

      setError(null);
      setStatus("tracking");
      const tracked: TrackedPosition = {
        coords: [coords.longitude, coords.latitude],
        latitude: coords.latitude,
        longitude: coords.longitude,
        altitude,
        speed,
        speedSource,
        accuracy,
        heading: coords.heading ?? null,
        altitudeAccuracy: coords.altitudeAccuracy ?? null,
        timestamp,
      };
      listeners.current.onPosition?.(tracked);
      setPosition(tracked);
    };

    const acceptLiveFix = (fix: Position) => {
      if (replaying) pendingFixes.push(fix);
      else handleValidPosition(fix);
    };

    const onVisibilityChange = async () => {
      if (document.visibilityState !== "visible") {
        hiddenSince ??= Math.max(trackingStartedAt, lastTimestampRef.current);
        return;
      }
      if (hiddenSince === null || replaying) return;
      const since = hiddenSince;
      hiddenSince = null;
      replaying = true;
      try {
        let afterId = 0;
        const limit = 10000;
        for (;;) {
          const { entries } = await BackgroundGeolocation.getLocationLog({
            afterId,
            limit,
          });
          if (cancelled) return;
          for (const fix of entries) {
            if (fix.time !== null && fix.time > since) {
              handleValidPosition(
                backgroundLocationToPosition(fix, Date.now()),
              );
            }
          }
          if (entries.length < limit) break;
          afterId = entries[entries.length - 1].id;
        }
      } catch (error) {
        if (!cancelled) console.warn("Reprise des points GPS Android :", error);
      } finally {
        replaying = false;
        for (const fix of pendingFixes.splice(0)) {
          if (!cancelled) handleValidPosition(fix);
        }
        if (
          !cancelled &&
          hiddenSince !== null &&
          document.visibilityState === "visible"
        )
          void onVisibilityChange();
      }
    };

    if (recoverAndroidFixes) {
      document.addEventListener("visibilitychange", onVisibilityChange);
      void onVisibilityChange();
    }

    const start = async () => {
      setStatus("waiting");
      setError(null);

      try {
        // Sur mobile, la permission se demande explicitement.
        if (Capacitor.isNativePlatform()) {
          // Notice d'information avant la première demande du système.
          const current =
            typeof Geolocation.checkPermissions === "function"
              ? await Geolocation.checkPermissions().catch(() => null)
              : null;
          const alreadyGranted =
            current?.location === "granted" ||
            current?.coarseLocation === "granted";
          if (!alreadyGranted && !(await requestLocationNotice())) {
            if (!cancelled) {
              setStatus("denied");
              setError("Localisation non autorisée.");
            }
            return;
          }
          if (cancelled) return;
          if (typeof Geolocation.requestPermissions === "function") {
            const permissions = await Geolocation.requestPermissions({
              permissions: ["location", "coarseLocation"],
            });
            const isGranted =
              permissions.location === "granted" ||
              permissions.coarseLocation === "granted";

            if (!isGranted) {
              if (!cancelled) {
                setStatus("denied");
                setError("Permission de localisation refusée.");
              }
              return;
            }
          }
        } else if (typeof Geolocation.checkPermissions === "function") {
          try {
            const perm = await Geolocation.checkPermissions();
            if (
              perm.location === "denied" &&
              perm.coarseLocation !== "granted"
            ) {
              if (!cancelled) {
                setStatus("denied");
                setError("Permission de localisation refusée.");
              }
              return;
            }
          } catch {
            // Ignorer si l'API permissions n'est pas supportée dans l'environnement web
          }
        }

        if (cancelled) return;

        // Sortie en cours sur téléphone : suivi maintenu écran éteint (service Android + notification).
        if (backgroundActive) {
          void BackgroundGeolocation.start(
            {
              ...BACKGROUND_TRACKING_NOTIFICATION,
              requestPermissions: true,
              stale: false,
              networkFallback: true,
              distanceFilter: 0,
              locationLog: recoverAndroidFixes,
            },
            (location, backgroundError) => {
              // Écran verrouillé, la page reste « visible » : on ne peut pas se fier à
              // l'état de la page. Les doublons avec le suivi au premier plan sont
              // rejetés par horodatage dans handleValidPosition.
              if (cancelled) return;
              if (backgroundError || !location) {
                lastFixRef.current = null;
                speedWindowRef.current = [];
                listeners.current.onSignalLost?.();
                if (backgroundError?.code === "NOT_AUTHORIZED") {
                  setStatus("denied");
                  setError("Permission de localisation refusée.");
                } else {
                  setStatus("waiting");
                  setError("Signal GPS indisponible pour le moment.");
                }
                return;
              }
              const receivedAtMs = Date.now();
              handleValidPosition(
                backgroundLocationToPosition(location, receivedAtMs),
                receivedAtMs,
              );
            },
          )
            .then(() => {
              if (cancelled) {
                void BackgroundGeolocation.stop().catch(() => undefined);
              } else {
                backgroundStarted = true;
              }
            })
            .catch((startError: unknown) => {
              if (!cancelled)
                console.warn("Suivi GPS Android en arrière-plan :", startError);
            });
        }

        // 1. Positionnement immédiat sans attendre le premier tick de watchPosition
        if (typeof Geolocation.getCurrentPosition === "function") {
          void Geolocation.getCurrentPosition(GPS_TRACKING_OPTIONS)
            .then((pos) => {
              if (
                !cancelled &&
                pos &&
                (!backgroundActive || document.visibilityState === "visible")
              ) {
                acceptLiveFix(pos);
              }
            })
            .catch(() => undefined);
        }

        // 2. Écoute continue cadencée à 1 seconde sur Android
        const id = await Geolocation.watchPosition(
          GPS_TRACKING_OPTIONS,
          (nextPosition, watchError) => {
            if (
              cancelled ||
              (backgroundActive && document.visibilityState !== "visible")
            )
              return;

            if (watchError || !nextPosition) {
              lastFixRef.current = null;
              speedWindowRef.current = [];
              listeners.current.onSignalLost?.();
              const errorMessage =
                watchError instanceof Error
                  ? watchError.message
                  : typeof watchError === "string"
                    ? watchError
                    : typeof watchError === "object" &&
                        watchError !== null &&
                        "message" in watchError
                      ? String((watchError as { message: unknown }).message)
                      : "";
              const errorCode =
                typeof watchError === "object" &&
                watchError !== null &&
                "code" in watchError
                  ? (watchError as { code: unknown }).code
                  : null;

              const isPermissionDenied =
                errorCode === 1 ||
                String(errorCode) === "1" ||
                errorMessage.toLowerCase().includes("denied") ||
                errorMessage.toLowerCase().includes("permission") ||
                errorMessage.toLowerCase().includes("manifest");

              const isLocationDisabled =
                errorMessage
                  .toLowerCase()
                  .includes("location services are not enabled") ||
                errorMessage.toLowerCase().includes("location_disabled");

              if (isPermissionDenied) {
                setStatus("denied");
                setError("Permission de localisation refusée.");
              } else if (isLocationDisabled) {
                setStatus("waiting");
                setError("Active la localisation (GPS) sur ton appareil.");
              } else {
                setStatus("waiting");
                setError("Signal GPS indisponible pour le moment.");
              }
              return;
            }

            acceptLiveFix(nextPosition);
          },
        );

        if (cancelled) {
          void Geolocation.clearWatch({ id }).catch(() => undefined);
        } else {
          watchId = id;
        }
      } catch (startError) {
        if (!cancelled) {
          console.warn("Erreur de géolocalisation :", startError);
          const msg =
            startError instanceof Error
              ? startError.message
              : typeof startError === "string"
                ? startError
                : typeof startError === "object" &&
                    startError !== null &&
                    "message" in startError
                  ? String((startError as { message: unknown }).message)
                  : "";
          const isPermissionDenied =
            msg.toLowerCase().includes("denied") ||
            msg.toLowerCase().includes("permission") ||
            msg.toLowerCase().includes("manifest");

          const isLocationDisabled =
            msg.toLowerCase().includes("location services are not enabled") ||
            msg.toLowerCase().includes("location_disabled");

          if (isPermissionDenied) {
            setStatus("denied");
            setError("Permission de localisation refusée.");
          } else if (isLocationDisabled) {
            setStatus("waiting");
            setError("Active la localisation (GPS) sur ton appareil.");
          } else {
            setStatus("waiting");
            setError("Impossible d'accéder à la position GPS.");
          }
        }
      }
    };

    void start();

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);

      if (watchId !== null) {
        void Geolocation.clearWatch({ id: watchId }).catch(() => undefined);
      }
      if (backgroundStarted) {
        void BackgroundGeolocation.stop().catch(() => undefined);
      }
    };
  }, [enabled, attempt, backgroundActive]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { position, status, error, resetSpeedHistory, retry };
}
