import { useEffect } from "react";
import {
  easeHeading,
  screenTopHeading,
  shortestAngleDelta,
} from "../services/deviceHeading";

// Lissage du cap affiché : un quart de tour suit le téléphone en moins d'une demi-seconde.
const TIME_CONSTANT_MS = 150;
// Variation minimale transmise : en dessous, le bruit du capteur ferait trembler la flèche.
const MIN_STEP_DEGREES = 1;
const SETTLED_DEGREES = 0.1;

// Transmet le cap du haut de l'écran, ou `null` quand il n'y a pas de cap
// absolu fiable. `onHeading` doit être stable (useCallback).
// Pas de délai d'expiration pendant l'écoute : Chrome n'émet un relevé que si
// l'orientation change de plus de 0,1°, un téléphone posé peut donc se taire.
// Le cap est périmé quand l'écoute s'arrête (vue quittée, appli masquée) :
// `null` est transmis aussitôt, et le cap revient avec le relevé suivant.
export function useDeviceHeading(
  enabled: boolean,
  onHeading: (heading: number | null) => void,
): void {
  useEffect(() => {
    if (!enabled) return;
    // Chrome et la WebView Android donnent le cap absolu dans un événement
    // dédié ; leur `deviceorientation` est relatif à la position de départ.
    const eventName =
      "ondeviceorientationabsolute" in window
        ? "deviceorientationabsolute"
        : "deviceorientation";
    let target: number | null = null;
    let shown: number | null = null;
    let emitted: number | null = null;
    let frame = 0;
    let lastFrameAt = 0;

    const emit = (heading: number | null) => {
      const unchanged =
        heading === null || emitted === null
          ? heading === emitted
          : Math.abs(shortestAngleDelta(emitted, heading)) < MIN_STEP_DEGREES;
      if (unchanged) return;
      emitted = heading;
      onHeading(heading);
    };

    const animate = (time: number) => {
      frame = 0;
      if (target === null || shown === null) return;
      shown = easeHeading(shown, target, time - lastFrameAt, TIME_CONSTANT_MS);
      lastFrameAt = time;
      emit(shown);
      if (Math.abs(shortestAngleDelta(shown, target)) > SETTLED_DEGREES) {
        frame = requestAnimationFrame(animate);
      }
    };

    const forget = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      target = null;
      shown = null;
      emit(null);
    };

    const onOrientation = (event: DeviceOrientationEvent) => {
      const { alpha, beta, gamma } = event;
      const heading =
        event.absolute && alpha !== null && beta !== null && gamma !== null
          ? screenTopHeading(
              { alpha, beta, gamma },
              window.screen.orientation?.angle ?? 0,
            )
          : null;
      if (heading === null) return forget();
      target = heading;
      if (shown === null) {
        shown = heading;
        emit(heading);
      } else if (!frame) {
        lastFrameAt = performance.now();
        frame = requestAnimationFrame(animate);
      }
    };

    const listen = () => window.addEventListener(eventName, onOrientation);
    const stop = () => {
      window.removeEventListener(eventName, onOrientation);
      forget();
    };
    const onVisibilityChange = () => (document.hidden ? stop() : listen());

    if (!document.hidden) listen();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stop();
    };
  }, [enabled, onHeading]);
}
