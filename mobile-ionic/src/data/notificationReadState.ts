import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
} from "react";
import { AppNotification, DEMO_NOTIFICATIONS } from "./demo";

export function createNotificationReadState(
  initial: AppNotification[] = DEMO_NOTIFICATIONS,
) {
  let notifications = initial.map((n) => ({ ...n }));
  const versions = new Map<string, number>();
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  return {
    getSnapshot: () => notifications,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read(id: string) {
      versions.set(id, (versions.get(id) ?? 0) + 1);
      notifications = notifications.map((n) =>
        n.id === id ? { ...n, read: true } : n,
      );
      emit();
    },
    add(notification: AppNotification) {
      notifications = [...notifications, notification];
      emit();
    },
    readAll(): () => void {
      const changed = new Map<string, number>();
      notifications = notifications.map((n) => {
        if (n.read) return n;
        const version = (versions.get(n.id) ?? 0) + 1;
        versions.set(n.id, version);
        changed.set(n.id, version);
        return { ...n, read: true };
      });
      emit();
      let applied = false;
      return () => {
        if (applied) return;
        applied = true;
        notifications = notifications.map((n) =>
          changed.has(n.id) && versions.get(n.id) === changed.get(n.id)
            ? { ...n, read: false }
            : n,
        );
        emit();
      };
    },
  };
}
export const NotificationReadContext = createContext<ReturnType<
  typeof createNotificationReadState
> | null>(null);
export function useNotificationReadState() {
  const shared = useContext(NotificationReadContext);
  const [local] = useState(createNotificationReadState);
  const state = shared ?? local;
  const notifications = useSyncExternalStore(
    state.subscribe,
    state.getSnapshot,
    state.getSnapshot,
  );
  return { notifications, read: state.read, readAll: state.readAll };
}
