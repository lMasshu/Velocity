import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "../services/apiClient";
import type { PrivacyRadiusMeters } from "../services/activitySeries";

export type PrivacySaveStatus = "idle" | "saving" | "saved" | "error";

export interface PrivacyRadiusSetting {
  /** Rayon affiché : le dernier choisi, ou le dernier confirmé après un échec. */
  value: number;
  status: PrivacySaveStatus;
  /** Affiche le rayon tout de suite et l'enregistre en arrière-plan. */
  select: (value: PrivacyRadiusMeters) => void;
}

/** Ce que le réglage affiche. `session` change à chaque nouvelle sortie. */
interface DisplayedSetting {
  activityId: string;
  session: number;
  value: number;
  status: PrivacySaveStatus;
}

/**
 * Envois d'une session : une seule requête à la fois, puis seulement la dernière valeur
 * choisie pendant cette requête, et non une requête par clic.
 */
interface SaveQueue {
  readonly activityId: string;
  readonly session: number;
  /** Dernière valeur confirmée par le serveur ; la valeur initiale au départ. */
  confirmed: number;
  /** Dernière valeur choisie, celle qu'affiche le réglage. */
  chosen: number;
  sending: boolean;
  /** Choix fait pendant l'envoi, qui partira ensuite ; null s'il n'y en a pas. */
  next: PrivacyRadiusMeters | null;
}

type Publish = (queue: SaveQueue, status: PrivacySaveStatus) => void;

/** Envoie une valeur ; la réponse décide de la suite (`settle`). */
function send(
  queue: SaveQueue,
  value: PrivacyRadiusMeters,
  publish: Publish,
): void {
  queue.sending = true;

  apiClient.updateActivityPrivacy(queue.activityId, value).then(
    ({ privacyRadiusMeters }) => {
      queue.confirmed = privacyRadiusMeters;
      settle(queue, "saved", publish);
    },
    () => settle(queue, "error", publish),
  );
}

/**
 * Fin d'une requête. Un choix fait entre-temps part à son tour, même si cette requête a
 * échoué : il la remplace. Sinon le réglage affiche la valeur du serveur, la nouvelle
 * après un succès, l'ancienne après un échec.
 */
function settle(
  queue: SaveQueue,
  outcome: "saved" | "error",
  publish: Publish,
): void {
  queue.sending = false;
  const next = queue.next;
  queue.next = null;

  if (next !== null && next !== queue.confirmed) {
    send(queue, next, publish);
    return;
  }

  // Le dernier choix est déjà la valeur du serveur : il n'y a rien à renvoyer.
  queue.chosen = queue.confirmed;
  publish(queue, next === null ? outcome : "saved");
}

/**
 * Rayon de masquage d'une sortie, réglé par son propriétaire. Le choix s'affiche tout de
 * suite ; les requêtes partent une à une, et un échec ramène la dernière valeur
 * confirmée par le serveur. Après le démontage, le dernier choix est encore envoyé, sans
 * plus toucher à l'état. Une autre sortie repart de sa valeur initiale.
 *
 * Pas encore utilisé, comme `PrivacyRadiusControl` : le réglage reviendra avec la carte
 * des abonnés (#120).
 */
export function usePrivacyRadius(
  activityId: string,
  initialValue: number,
): PrivacyRadiusSetting {
  const [displayed, setDisplayed] = useState<DisplayedSetting>({
    activityId,
    session: 0,
    value: initialValue,
    status: "idle",
  });
  const queueRef = useRef<SaveQueue | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Une autre sortie repart de sa valeur initiale dès ce rendu, sans montrer l'ancienne.
  let current = displayed;
  if (displayed.activityId !== activityId) {
    current = {
      activityId,
      session: displayed.session + 1,
      value: initialValue,
      status: "idle",
    };
    setDisplayed(current);
  }

  const publish = useCallback<Publish>((queue, status) => {
    if (!mountedRef.current) return;

    // Une réponse d'une session passée (autre sortie) ne touche pas l'affichage.
    const value = queue.chosen;
    setDisplayed((previous) =>
      previous.session === queue.session
        ? { ...previous, value, status }
        : previous,
    );
  }, []);

  const { session, value } = current;
  const select = useCallback(
    (radius: PrivacyRadiusMeters) => {
      // Première modification de la session : la valeur affichée est encore l'initiale.
      let queue = queueRef.current;
      if (queue === null || queue.session !== session) {
        queue = {
          activityId,
          session,
          confirmed: value,
          chosen: value,
          sending: false,
          next: null,
        };
        queueRef.current = queue;
      }

      if (radius === queue.chosen) return;

      queue.chosen = radius;
      publish(queue, "saving");

      if (queue.sending) {
        queue.next = radius;
        return;
      }
      send(queue, radius, publish);
    },
    [activityId, session, value, publish],
  );

  return { value: current.value, status: current.status, select };
}
