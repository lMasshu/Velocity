import {
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Capacitor } from "@capacitor/core";
import { Haptics, NotificationType } from "@capacitor/haptics";
import { ToastContext, ToastInput } from "../hooks/useToasts";
import {
  createNotificationReadState,
  NotificationReadContext,
} from "../data/notificationReadState";
import "./ToastHost.css";

interface Toast extends ToastInput {
  id: string;
}
function ToastItem({
  toast,
  dismiss,
  blocked,
}: {
  toast: Toast;
  dismiss: (id: string) => void;
  blocked: boolean;
}): React.JSX.Element {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const remaining = useRef(toast.action ? 8000 : 4000);
  useEffect(() => {
    if (hovered || focused || blocked) return;
    const started = Date.now();
    const timer = window.setTimeout(() => dismiss(toast.id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(
        0,
        remaining.current - (Date.now() - started),
      );
    };
  }, [dismiss, toast.id, hovered, focused, blocked]);
  return (
    <li
      className={`sq-toast sq-toast-${toast.tone ?? "info"}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setFocused(false);
      }}
    >
      <span role={toast.tone === "error" ? "alert" : "status"}>
        {toast.message}
      </span>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            dismiss(toast.id);
            toast.action?.run();
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label={`Fermer ${toast.message}`}
        onClick={() => dismiss(toast.id)}
      >
        ×
      </button>
    </li>
  );
}
export default function ToastHost({
  children,
}: {
  children: ReactNode;
}): React.JSX.Element {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [blocked, setBlocked] = useState(false);
  const [notifications] = useState(createNotificationReadState);
  const counter = useRef(0);
  const dismissToast = useCallback(
    (id: string) =>
      setToasts((current) => current.filter((toast) => toast.id !== id)),
    [],
  );
  const showToast = useCallback((input: ToastInput) => {
    const id = `toast-${++counter.current}`;
    setToasts((current) => [...current, { ...input, id }]);
    // Succès et erreur vibrent sur l'appareil ; l'info reste muette, trop fréquente.
    if (
      (input.tone === "success" || input.tone === "error") &&
      Capacitor.isNativePlatform()
    ) {
      void Haptics.notification({
        type:
          input.tone === "success"
            ? NotificationType.Success
            : NotificationType.Error,
      }).catch(() => undefined);
    }
    return id;
  }, []);
  useEffect(() => {
    const overlays = new Set<EventTarget | null>();
    const present = (event: Event) => {
      overlays.add(event.target);
      setBlocked(true);
    };
    const dismiss = (event: Event) => {
      overlays.delete(event.target);
      setBlocked(overlays.size > 0);
    };
    const presentEvents = [
      "ionModalWillPresent",
      "ionAlertWillPresent",
      "ionActionSheetWillPresent",
    ];
    const dismissEvents = [
      "ionModalDidDismiss",
      "ionAlertDidDismiss",
      "ionActionSheetDidDismiss",
    ];
    presentEvents.forEach((name) => document.addEventListener(name, present));
    dismissEvents.forEach((name) => document.addEventListener(name, dismiss));
    return () => {
      presentEvents.forEach((name) =>
        document.removeEventListener(name, present),
      );
      dismissEvents.forEach((name) =>
        document.removeEventListener(name, dismiss),
      );
    };
  }, []);
  const api = useMemo(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast],
  );
  return (
    <ToastContext.Provider value={api}>
      <NotificationReadContext.Provider value={notifications}>
        {children}
        <ol
          className="sq-toast-stack"
          aria-label="Notifications temporaires"
          hidden={blocked}
        >
          {toasts
            .slice(0, 3)
            .reverse()
            .map((toast) => (
              <ToastItem
                key={toast.id}
                toast={toast}
                dismiss={dismissToast}
                blocked={blocked}
              />
            ))}
        </ol>
      </NotificationReadContext.Provider>
    </ToastContext.Provider>
  );
}
