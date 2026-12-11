import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { apiClient } from "../services/apiClient";
import { MessageUnreadContext } from "./messageUnread";
import { useMessageEvents, useMessageFeed } from "./messageEvents";
import { pushMessageEvent } from "../services/androidPush";

/** Relevé de secours : rapide quand le flux temps réel est coupé, espacé quand il est ouvert. */
const POLL_MS = 5000;
const CONNECTED_POLL_MS = 30_000;

export default function MessageUnreadProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [unreadCount, setUnreadCount] = useState(0);
  const request = useRef<AbortController | null>(null);
  /** Un changement signalé pendant une lecture la fait suivre d'une seule autre. */
  const refreshPending = useRef(false);
  const { connected } = useMessageEvents();

  /**
   * `fresh` : le compteur a changé depuis le début d'une éventuelle lecture en cours. Elle
   * n'est pas annulée (annuler n'arrête pas la requête côté serveur) : une rafale de signaux
   * ne donne qu'une relecture, après elle.
   */
  const refresh = useCallback((fresh: boolean) => {
    if (request.current) {
      if (fresh) refreshPending.current = true;
      return;
    }

    const run = () => {
      const controller = new AbortController();
      request.current = controller;
      void apiClient
        .getUnreadMessageCount(controller.signal)
        .then((count) => {
          if (!controller.signal.aborted) setUnreadCount(count);
        })
        .catch(() => {
          // Le badge garde sa dernière valeur connue jusqu’au prochain passage.
        })
        .finally(() => {
          if (request.current !== controller) return;
          request.current = null;
          if (refreshPending.current) {
            refreshPending.current = false;
            run();
          }
        });
    };
    run();
  }, []);

  const refreshUnread = useCallback(() => refresh(true), [refresh]);

  // Tout signal hors « en train d'écrire » peut changer le compteur, comme une reconnexion.
  useMessageFeed((event) => {
    if (event.type !== "typing" && !document.hidden) refresh(true);
  });

  useEffect(() => {
    const refreshVisible = () => {
      if (!document.hidden) refresh(false);
    };
    refreshVisible();
    const timer = window.setInterval(
      refreshVisible,
      connected ? CONNECTED_POLL_MS : POLL_MS,
    );
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("focus", refreshVisible);
    window.addEventListener("online", refreshVisible);
    window.addEventListener(pushMessageEvent, refreshUnread);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      window.removeEventListener(pushMessageEvent, refreshUnread);
      request.current?.abort();
      request.current = null;
      refreshPending.current = false;
    };
  }, [connected, refresh, refreshUnread]);

  return (
    <MessageUnreadContext.Provider value={{ unreadCount, refreshUnread }}>
      {children}
    </MessageUnreadContext.Provider>
  );
}
