import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Lecture d'une ressource d'équipe. Une fois reçue, la donnée reste affichée pendant un
 * rechargement, et après un rechargement en échec (`error` renseignée) : l'écran ne
 * repasse jamais par l'état de chargement.
 */
export type TeamResource<T> =
  | { status: "loading" }
  | { status: "failed"; error: unknown }
  | { status: "ready"; data: T; reloading: boolean; error: unknown };

export interface TeamResourceControls<T> {
  resource: TeamResource<T>;
  /** Relit la ressource (tout de suite si elle est active, sinon à sa prochaine activation). */
  reload: () => void;
  /** Remplace la donnée par la réponse d'une action ; une lecture en cours est ignorée. */
  setData: (data: T | ((current: T) => T)) => void;
}

/**
 * Charge `load` quand `enabled` est vrai : au montage, à chaque réactivation (retour sur la
 * page), à chaque `reload()` et quand `refreshKey` change. Une lecture en cours est
 * abandonnée quand la page est quittée. `load` doit être stable (`useCallback`).
 */
export function useTeamResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  enabled: boolean,
  refreshKey: unknown = null,
): TeamResourceControls<T> {
  const [resource, setResource] = useState<TeamResource<T>>({
    status: "loading",
  });
  const [version, setVersion] = useState(0);
  // Numéro de la dernière lecture lancée : une réponse plus ancienne, ou arrivée après
  // `setData`, ne remplace jamais une donnée plus récente.
  const generation = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();
    const current = ++generation.current;
    const isCurrent = () =>
      !controller.signal.aborted && current === generation.current;

    setResource((previous) =>
      previous.status === "ready"
        ? { ...previous, reloading: true }
        : { status: "loading" },
    );
    load(controller.signal).then(
      (data) => {
        if (isCurrent()) {
          setResource({ status: "ready", data, reloading: false, error: null });
        }
      },
      (error: unknown) => {
        if (!isCurrent()) return;
        setResource((previous) =>
          previous.status === "ready"
            ? { ...previous, reloading: false, error }
            : { status: "failed", error },
        );
      },
    );

    return () => controller.abort();
  }, [enabled, load, version, refreshKey]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);

  const setData = useCallback((update: T | ((current: T) => T)) => {
    generation.current += 1;
    setResource((previous) => {
      if (typeof update !== "function") {
        return { status: "ready", data: update, reloading: false, error: null };
      }
      if (previous.status !== "ready") return previous;
      const data = (update as (current: T) => T)(previous.data);
      return { status: "ready", data, reloading: false, error: null };
    });
  }, []);

  return { resource, reload, setData };
}
