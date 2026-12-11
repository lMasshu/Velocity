import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import {
  useCallback,
  useEffect,
  useRef,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";

/** Durée d’un appui long, annulé si le doigt bouge. */
export const LONG_PRESS_MS = 450;
/** Glissement vers la droite au-delà duquel le relâchement répond au message. */
export const SWIPE_REPLY_PX = 64;
/** Déplacement maximal de la bulle qui suit le doigt. */
const SWIPE_MAX_PX = 88;
/** Mouvement toléré avant de décider entre glissement, défilement ou rien. */
const MOVE_TOLERANCE_PX = 10;

/** Variables CSS posées sur la ligne du message pendant le glissement. */
const OFFSET_VARIABLE = "--friend-chat-swipe";
const PROGRESS_VARIABLE = "--friend-chat-swipe-progress";
/** Classe du retour en place animé (désactivé par `prefers-reduced-motion`). */
const RELEASE_CLASS = "friend-chat-swipe-release";

type Phase = "pending" | "swipe" | "ignored";

interface Press {
  pointerId: number;
  startX: number;
  startY: number;
  phase: Phase;
  offset: number;
  /** Seuil franchi pendant ce glissement : une seule vibration. */
  armed: boolean;
}

/** Vibration légère sur l’appareil ; sans effet ailleurs ni en cas d’échec. */
function tapFeedback(): void {
  if (!Capacitor.isNativePlatform()) return;
  try {
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
  } catch {
    // Retour haptique facultatif.
  }
}

export interface MessageGestureHandlers {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>) => void;
}

/**
 * Gestes d’une bulle, au doigt ou au stylet : appui long (menu) et glissement vers la droite
 * (répondre). La souris a le clic droit, que `onContextMenu` intercepte aussi, comme l’appui
 * long d’Android. La bulle suit le doigt par deux variables CSS posées sur `lineRef`, sans
 * rendu React. `touch-action: pan-y` laisse au navigateur le défilement vertical, qui annule
 * le geste (`pointercancel`).
 */
export function useMessageGestures({
  enabled,
  lineRef,
  onLongPress,
  onSwipe,
}: {
  enabled: boolean;
  lineRef: RefObject<HTMLElement | null>;
  onLongPress: () => void;
  onSwipe: () => void;
}): MessageGestureHandlers {
  const press = useRef<Press | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const clearTimer = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }, []);

  const setOffset = useCallback(
    (offset: number, release: boolean) => {
      const line = lineRef.current;
      if (!line) return;
      line.classList.toggle(RELEASE_CLASS, release);
      line.style.setProperty(OFFSET_VARIABLE, `${offset}px`);
      line.style.setProperty(
        PROGRESS_VARIABLE,
        String(Math.min(1, offset / SWIPE_REPLY_PX)),
      );
    },
    [lineRef],
  );

  const end = useCallback(() => {
    clearTimer();
    if (press.current?.phase === "swipe") setOffset(0, true);
    press.current = null;
  }, [clearTimer, setOffset]);

  useEffect(() => {
    if (!enabled) end();
    return clearTimer;
  }, [clearTimer, enabled, end]);

  const onPointerDown = (event: PointerEvent<HTMLElement>): void => {
    if (!enabled || event.pointerType === "mouse" || !event.isPrimary) return;
    end();
    press.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      phase: "pending",
      offset: 0,
      armed: false,
    };
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      if (press.current?.phase !== "pending") return;
      press.current.phase = "ignored";
      tapFeedback();
      onLongPress();
    }, LONG_PRESS_MS);
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>): void => {
    const current = press.current;
    if (!current || current.pointerId !== event.pointerId) return;

    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (current.phase === "pending") {
      if (Math.hypot(dx, dy) <= MOVE_TOLERANCE_PX) return;
      clearTimer();
      current.phase = dx > Math.abs(dy) ? "swipe" : "ignored";
      if (current.phase === "swipe") {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Capture facultative : le glissement continue tant que le doigt reste sur la bulle.
        }
      }
    }
    if (current.phase !== "swipe") return;

    current.offset = Math.max(0, Math.min(dx, SWIPE_MAX_PX));
    setOffset(current.offset, false);
    if (!current.armed && current.offset >= SWIPE_REPLY_PX) {
      current.armed = true;
      tapFeedback();
    } else if (current.offset < SWIPE_REPLY_PX) {
      current.armed = false;
    }
  };

  const onPointerUp = (event: PointerEvent<HTMLElement>): void => {
    const current = press.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const replies = current.phase === "swipe" && current.armed;
    end();
    if (replies) onSwipe();
  };

  const onPointerCancel = (event: PointerEvent<HTMLElement>): void => {
    if (press.current?.pointerId === event.pointerId) end();
  };

  const onContextMenu = (event: MouseEvent<HTMLElement>): void => {
    // Ni menu natif ni sélection du navigateur : le menu du message les remplace.
    event.preventDefault();
    if (!enabled) return;
    const longPressDone = press.current?.phase === "ignored";
    end();
    // L’appui long d’Android émet aussi `contextmenu` : le menu n’est ouvert qu’une fois.
    if (!longPressDone) onLongPress();
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onContextMenu,
  };
}
