import { useEffect, useRef, useState } from "react";

/** Rafraîchissement du temps restant : la minute est la plus petite unité affichée. */
export const DUEL_CLOCK_INTERVAL_MS = 30_000;

/**
 * Heure de l'appareil en millisecondes, relue toutes les 30 s tant que la page est affichée,
 * puis dès son retour : le temps restant suit sans relire l'API. Rien ne tourne pendant la
 * visite d'une autre page.
 */
export function useDuelClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;

    setNow(Date.now());
    const timer = window.setInterval(
      () => setNow(Date.now()),
      DUEL_CLOCK_INTERVAL_MS,
    );
    return () => window.clearInterval(timer);
  }, [active]);

  return now;
}

/**
 * Appelle `refresh` quand l'une des `deadlines` passe (réponse, départ, fin de la
 * compétition, clôture) : l'API présente alors un autre statut. Une échéance ne déclenche
 * qu'une relecture, même si l'API répond encore l'ancien statut (horloges décalées).
 * `refresh` doit être stable (`useCallback`).
 */
export function useDeadlineRefresh(
  deadlines: readonly number[],
  now: number,
  enabled: boolean,
  refresh: () => void,
): void {
  const lastHandled = useRef(Number.NEGATIVE_INFINITY);
  const latestDue = deadlines.reduce(
    (latest, deadline) =>
      deadline <= now && deadline > latest ? deadline : latest,
    Number.NEGATIVE_INFINITY,
  );

  useEffect(() => {
    if (!enabled || latestDue <= lastHandled.current) return;

    lastHandled.current = latestDue;
    refresh();
  }, [enabled, latestDue, refresh]);
}
