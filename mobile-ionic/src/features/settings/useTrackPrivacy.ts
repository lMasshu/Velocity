import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "../../services/apiClient";
import {
  announceTrackPrivacyChanged,
  type TrackPrivacySettings,
} from "../../services/trackPrivacy";

export type TrackPrivacySaveStatus = "idle" | "saving" | "saved" | "error";

export interface TrackPrivacySetting {
  /** Réglage affiché : le dernier choisi, ou le dernier confirmé après un échec. */
  value: TrackPrivacySettings;
  status: TrackPrivacySaveStatus;
  /** Affiche le réglage tout de suite et l'enregistre en arrière-plan. */
  select: (next: TrackPrivacySettings) => void;
}

/**
 * Envois du réglage : une seule requête à la fois, puis seulement le dernier choix fait
 * pendant cette requête, et non une requête par clic.
 */
interface SaveQueue {
  /** Dernier réglage confirmé par le serveur ; le réglage initial au départ. */
  confirmed: TrackPrivacySettings;
  /** Dernier réglage choisi, celui qu'affiche la page. */
  chosen: TrackPrivacySettings;
  sending: boolean;
  /** Choix fait pendant l'envoi, qui partira ensuite ; null s'il n'y en a pas. */
  next: TrackPrivacySettings | null;
}

type Publish = (status: TrackPrivacySaveStatus) => void;

const sameSettings = (a: TrackPrivacySettings, b: TrackPrivacySettings) =>
  a.visibility === b.visibility && a.maskMeters === b.maskMeters;

const settingsKey = ({ visibility, maskMeters }: TrackPrivacySettings) =>
  `${visibility}:${maskMeters}`;

/**
 * Envoie un réglage ; la réponse décide de la suite (`settle`). Chaque succès est annoncé,
 * même si un choix suivant échoue ensuite : le serveur a changé.
 */
function send(
  queue: SaveQueue,
  settings: TrackPrivacySettings,
  publish: Publish,
): void {
  queue.sending = true;

  apiClient.updateTrackPrivacy(settings).then(
    (saved) => {
      queue.confirmed = saved;
      announceTrackPrivacyChanged();
      settle(queue, "saved", publish);
    },
    () => settle(queue, "error", publish),
  );
}

/**
 * Fin d'une requête. Un choix fait entre-temps part à son tour, même si cette requête a
 * échoué : il la remplace. Sinon la page affiche le réglage du serveur, le nouveau après
 * un succès, l'ancien après un échec.
 */
function settle(
  queue: SaveQueue,
  outcome: "saved" | "error",
  publish: Publish,
): void {
  queue.sending = false;
  const next = queue.next;
  queue.next = null;

  if (next !== null && !sameSettings(next, queue.confirmed)) {
    send(queue, next, publish);
    return;
  }

  // Le dernier choix est déjà le réglage du serveur : il n'y a rien à renvoyer.
  queue.chosen = queue.confirmed;
  publish(next === null ? outcome : "saved");
}

/**
 * Carte des sorties du joueur connecté (#120), réglée dans les paramètres. Le choix
 * s'affiche tout de suite ; les requêtes partent une à une, et un échec ramène le dernier
 * réglage confirmé par le serveur. Après le démontage, le dernier choix est encore
 * envoyé, sans plus toucher à l'état.
 *
 * `saved` est le réglage du profil en mémoire. Quand il change hors de tout envoi (profil
 * relu après un démarrage hors ligne, réglage changé sur un autre appareil), l'affichage
 * le reprend : un choix fait ensuite part de la vraie valeur, sans écraser un rayon de
 * 500 m par celui de 200 m affiché à tort. Pendant un envoi, sa réponse fait foi.
 *
 * `onSaved` suit le dernier réglage enregistré, démontage compris, pour relire ce profil.
 */
export function useTrackPrivacy(
  saved: TrackPrivacySettings,
  onSaved?: () => Promise<void> | void,
): TrackPrivacySetting {
  const [displayed, setDisplayed] = useState<{
    value: TrackPrivacySettings;
    status: TrackPrivacySaveStatus;
  }>({ value: saved, status: "idle" });
  const [syncedKey, setSyncedKey] = useState(() => settingsKey(saved));
  const queueRef = useRef<SaveQueue | null>(null);
  const mountedRef = useRef(true);
  const onSavedRef = useRef(onSaved);

  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Profil relu avec un autre réglage : repris dès ce rendu, sauf pendant un envoi.
  const savedKey = settingsKey(saved);
  if (savedKey !== syncedKey) {
    setSyncedKey(savedKey);
    if (
      displayed.status !== "saving" &&
      !sameSettings(displayed.value, saved)
    ) {
      setDisplayed({ value: saved, status: "idle" });
    }
  }

  const publish = useCallback<Publish>((status) => {
    // Même après le démontage : le profil en mémoire doit suivre le réglage enregistré.
    // Une relecture qui échoue ne change rien à ce réglage : l'erreur est ignorée.
    if (status === "saved") {
      void Promise.resolve()
        .then(() => onSavedRef.current?.())
        .catch(() => undefined);
    }

    const queue = queueRef.current;
    if (!mountedRef.current || queue === null) return;
    setDisplayed({ value: queue.chosen, status });
  }, []);

  const select = useCallback(
    (next: TrackPrivacySettings) => {
      // Hors envoi, le réglage affiché est celui du serveur : confirmé, ou relu dans le profil.
      let queue = queueRef.current;
      if (queue === null || !queue.sending) {
        queue = {
          confirmed: displayed.value,
          chosen: displayed.value,
          sending: false,
          next: null,
        };
        queueRef.current = queue;
      }

      if (sameSettings(next, queue.chosen)) return;

      queue.chosen = next;
      publish("saving");

      if (queue.sending) {
        queue.next = next;
        return;
      }
      send(queue, next, publish);
    },
    [displayed.value, publish],
  );

  return { value: displayed.value, status: displayed.status, select };
}
