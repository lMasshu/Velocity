import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ApiError, apiClient } from "../services/apiClient";
import {
  MessageEventsContext,
  type MessageFeedEvent,
  type MessageFeedListener,
} from "./messageEvents";

/** Attente avant chaque nouvelle tentative après une coupure (ms), puis 30 s au plus. */
const RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
/** Un flux resté ouvert aussi longtemps remet l'attente à sa première marche. */
const STABLE_CONNECTION_MS = 30_000;
const MAX_DELAY_MS = RECONNECT_DELAYS_MS[RECONNECT_DELAYS_MS.length - 1];
/** Renouvellement plus court : aucun signal n'a pu se perdre, rien à relire. */
const SEAMLESS_RENEWAL_MS = 2_000;

/** Session refusée : plus de tentative tant que le jeton ne change pas. */
function isAuthRefusal(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.status === 401 || error.status === 403)
  );
}

/**
 * Refus du serveur (trop de flux, serveur saturé, route absente d'une API antérieure) :
 * attendre la plus longue marche plutôt que d'insister.
 */
function isServerRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400;
}

/**
 * Flux temps réel unique de la messagerie. Ouvert tant qu'une session existe et que
 * l'application est visible ; fermé en arrière-plan (le push prend le relais), à la
 * déconnexion et au démontage. Après une coupure, reconnexion progressive (1, 2, 5, 10 puis
 * 30 s) ; après un `401` ou un `403`, aucune tentative avant un changement de session. Une
 * fin annoncée par « : renouvellement » (toutes les 5 minutes) n'est pas une coupure :
 * reconnexion immédiate, sans relecture si elle aboutit en moins de 2 s.
 */
export default function MessageEventsProvider({
  enabled,
  children,
}: {
  /** Session ouverte. */
  enabled: boolean;
  children: ReactNode;
}) {
  const [connected, setConnected] = useState(false);
  const listeners = useRef(new Set<MessageFeedListener>());

  const subscribe = useCallback((listener: MessageFeedListener) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;

    let stream: AbortController | null = null;
    let retryTimer: number | undefined;
    let attempt = 0;
    /** Version de session refusée par le serveur, ou null. */
    let refusedSession: number | null = null;
    /** Fin annoncée par « : renouvellement » du flux précédent, ou null. */
    let renewedAt: number | null = null;
    let stopped = false;

    const emit = (event: MessageFeedEvent) => {
      for (const listener of [...listeners.current]) listener(event);
    };

    const clearRetry = () => {
      window.clearTimeout(retryTimer);
      retryTimer = undefined;
    };

    const close = () => {
      clearRetry();
      stream?.abort();
      stream = null;
      setConnected(false);
    };

    const scheduleRetry = (delay: number) => {
      clearRetry();
      retryTimer = window.setTimeout(open, delay);
    };

    function open(): void {
      clearRetry();
      if (stopped || stream || document.hidden) return;
      if (refusedSession === apiClient.authSessionVersion) return;
      refusedSession = null;

      const controller = new AbortController();
      stream = controller;
      let openedAt: number | null = null;

      const finish = (error: unknown, renewal = false) => {
        if (controller.signal.aborted || stream !== controller) return;
        stream = null;
        if (renewal) {
          // Fin normale (session revérifiée) : reconnexion immédiate, sans repasser par le
          // relevé de secours rapide ni par la reconnexion progressive.
          attempt = 0;
          renewedAt = Date.now();
          open();
          return;
        }
        renewedAt = null;
        setConnected(false);
        if (isAuthRefusal(error)) {
          refusedSession = apiClient.authSessionVersion;
          return;
        }
        if (openedAt !== null && Date.now() - openedAt >= STABLE_CONNECTION_MS)
          attempt = 0;
        const delay = isServerRefusal(error)
          ? MAX_DELAY_MS
          : RECONNECT_DELAYS_MS[
              Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)
            ];
        attempt += 1;
        scheduleRetry(delay);
      };

      apiClient
        .watchMessageEvents(controller.signal, {
          onOpen: () => {
            if (controller.signal.aborted) return;
            openedAt = Date.now();
            // Rien n'a pu être manqué pendant un renouvellement de moins de 2 s : pas de
            // relecture complète toutes les 5 minutes.
            const seamless =
              renewedAt !== null && openedAt - renewedAt < SEAMLESS_RENEWAL_MS;
            renewedAt = null;
            setConnected(true);
            if (!seamless) emit({ type: "connected" });
          },
          onSignal: (event) => {
            if (!controller.signal.aborted) emit(event);
          },
        })
        .then(
          (end) => finish(null, end === "renewal"),
          (error: unknown) => finish(error),
        );
    }

    const onVisibility = () => {
      if (document.hidden) close();
      else if (!stream && retryTimer === undefined) open();
    };
    // Le réseau revient : inutile d'attendre la fin de la marche en cours.
    const onOnline = () => {
      if (!stream) open();
    };

    open();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      close();
    };
  }, [enabled]);

  const value = useMemo(
    () => ({ connected: enabled && connected, subscribe }),
    [connected, enabled, subscribe],
  );

  return (
    <MessageEventsContext.Provider value={value}>
      {children}
    </MessageEventsContext.Provider>
  );
}
