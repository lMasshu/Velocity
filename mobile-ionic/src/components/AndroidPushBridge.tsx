import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { apiClient, ApiError } from "../services/apiClient";
import {
  isAndroidPush,
  nativePush,
  pushDestination,
  pushMessageEvent,
  pushTap,
  syncPush,
} from "../services/androidPush";

export default function AndroidPushBridge({ playerId }: { playerId: string }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isAndroidPush()) return;
    const peerId = /^\/amis\/([^/]+)\/messages\/?$/.exec(pathname)?.[1] ?? null;
    void nativePush.setConversation({ peerId }).catch(() => undefined);
  }, [pathname]);

  useEffect(() => {
    if (!isAndroidPush()) return;
    const session = new AbortController();
    let opening = false;
    let anotherTap = false;
    const open = async () => {
      if (session.signal.aborted) return;
      if (opening) {
        anotherTap = true;
        return;
      }
      opening = true;
      try {
        const state = await nativePush.readState();
        const tap = pushTap(
          state.tap,
          state.activeBinding,
          state.consentPlayer === playerId,
        );
        if (!tap || session.signal.aborted) return;
        const signal = AbortSignal.any([
          session.signal,
          AbortSignal.timeout(8_000),
        ]);
        const target = await apiClient
          .pushTarget(tap.eventId, signal)
          .catch((error: unknown) => {
            if (
              error instanceof ApiError &&
              [401, 403, 404].includes(error.status)
            )
              return null;
            throw error;
          });
        const current = await nativePush.readState();
        if (
          session.signal.aborted ||
          current.activeBinding !== tap.bindingId ||
          current.consentPlayer !== playerId ||
          current.tap !== state.tap
        )
          return;
        await nativePush.acknowledge({ tap: true, value: state.tap });
        const path = pushDestination(target);
        if (path && !session.signal.aborted) {
          navigate(
            path,
            path.startsWith("/defis#raid-")
              ? { state: { pushRaidAt: Date.now() } }
              : undefined,
          );
        }
      } finally {
        opening = false;
        if (anotherTap) {
          anotherTap = false;
          tryOpen();
        }
      }
    };
    const tryOpen = () => {
      void open().catch(() => undefined);
    };
    const refresh = () => {
      tryOpen();
      void syncPush(playerId, session.signal).catch(() => undefined);
    };
    const listeners = [
      nativePush.addListener("resume", refresh),
      nativePush.addListener("tokenChanged", refresh),
      nativePush.addListener("tap", tryOpen),
      nativePush.addListener("message", (detail) => {
        if (!session.signal.aborted)
          window.dispatchEvent(new CustomEvent(pushMessageEvent, { detail }));
      }),
    ];
    listeners.forEach((listener) => {
      void listener.catch(() => undefined);
    });
    window.addEventListener("online", refresh);
    refresh();
    return () => {
      session.abort();
      window.removeEventListener("online", refresh);
      listeners.forEach((listener) => {
        void listener.then((handle) => handle.remove()).catch(() => undefined);
      });
      void nativePush.setConversation({ peerId: null }).catch(() => undefined);
    };
  }, [navigate, playerId]);

  return null;
}
