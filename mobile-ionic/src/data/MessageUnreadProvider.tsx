import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { apiClient } from "../services/apiClient";
import { MessageUnreadContext } from "./messageUnread";
import { pushMessageEvent } from "../services/androidPush";

const POLL_MS = 5000;

export default function MessageUnreadProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [unreadCount, setUnreadCount] = useState(0);
  const request = useRef<AbortController | null>(null);

  const refresh = useCallback((replace: boolean) => {
    if (request.current && !replace) return;
    request.current?.abort();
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
        if (request.current === controller) request.current = null;
      });
  }, []);

  const refreshUnread = useCallback(() => refresh(true), [refresh]);

  useEffect(() => {
    const refreshVisible = () => {
      if (!document.hidden) refresh(false);
    };
    refreshVisible();
    const timer = window.setInterval(refreshVisible, POLL_MS);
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
    };
  }, [refresh, refreshUnread]);

  return (
    <MessageUnreadContext.Provider value={{ unreadCount, refreshUnread }}>
      {children}
    </MessageUnreadContext.Provider>
  );
}
