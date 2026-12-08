// Notice affichée une fois avant la première demande d'autorisation de position
// d'Android : elle explique l'usage avant que le système ne pose la question.

export const LOCATION_NOTICE_KEY = "velocity_location_notice_v1";
export const LOCATION_NOTICE_EVENT = "velocity:location-notice";

let pending: Promise<boolean> | null = null;
let settle: ((accepted: boolean) => void) | null = null;

export function isLocationNoticeAccepted(): boolean {
  try {
    return localStorage.getItem(LOCATION_NOTICE_KEY) === "accepted";
  } catch {
    return false;
  }
}

/** Résout `true` si la personne accepte de continuer vers l'autorisation. */
export function requestLocationNotice(): Promise<boolean> {
  if (isLocationNoticeAccepted()) return Promise.resolve(true);
  if (!pending) {
    pending = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    window.dispatchEvent(new Event(LOCATION_NOTICE_EVENT));
  }
  return pending;
}

export function answerLocationNotice(accepted: boolean): void {
  if (accepted) {
    try {
      localStorage.setItem(LOCATION_NOTICE_KEY, "accepted");
    } catch {
      // Sans stockage, la notice sera simplement proposée à nouveau.
    }
  }
  const resolve = settle;
  pending = null;
  settle = null;
  resolve?.(accepted);
}

export function hasPendingLocationNotice(): boolean {
  return pending !== null;
}
