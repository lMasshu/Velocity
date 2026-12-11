import { createContext, useContext, useEffect, useRef } from "react";
import type { MessageSignal } from "../services/messageSignals";

/**
 * Ce que reçoivent les abonnés du flux : un signal, ou `connected` à chaque (re)connexion,
 * pour tout relire une fois (les signaux émis pendant une coupure ne sont jamais rejoués).
 */
export type MessageFeedEvent = MessageSignal | { type: "connected" };

export type MessageFeedListener = (event: MessageFeedEvent) => void;

export interface MessageEventsValue {
  /** Flux ouvert : les relevés de secours peuvent s'espacer. */
  connected: boolean;
  /** Abonne un écouteur aux signaux ; renvoie la fonction de désabonnement. */
  subscribe: (listener: MessageFeedListener) => () => void;
}

/** Sans fournisseur (tests, écran hors session) : jamais connecté, aucun signal. */
export const MessageEventsContext = createContext<MessageEventsValue>({
  connected: false,
  subscribe: () => () => undefined,
});

export function useMessageEvents(): MessageEventsValue {
  return useContext(MessageEventsContext);
}

/**
 * Appelle `listener` à chaque signal, sans réabonner quand la fonction change d'un rendu à
 * l'autre : seule la dernière version est appelée.
 */
export function useMessageFeed(
  listener: MessageFeedListener,
  enabled = true,
): void {
  const { subscribe } = useMessageEvents();
  const latest = useRef(listener);

  useEffect(() => {
    latest.current = listener;
  });

  useEffect(() => {
    if (!enabled) return;
    return subscribe((event) => latest.current(event));
  }, [enabled, subscribe]);
}
