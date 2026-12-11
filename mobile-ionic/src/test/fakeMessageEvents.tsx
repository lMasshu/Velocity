import { act } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  MessageEventsContext,
  type MessageFeedEvent,
  type MessageFeedListener,
} from "../data/messageEvents";

/**
 * Flux temps réel simulé pour les tests des consommateurs : `emit` envoie un signal aux
 * abonnés, `Provider` les rend disponibles avec l'état `connected` choisi.
 */
export function fakeMessageEvents() {
  const listeners = new Set<MessageFeedListener>();
  const subscribe = (listener: MessageFeedListener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  function Provider({
    connected = false,
    children,
  }: {
    connected?: boolean;
    children: ReactNode;
  }) {
    return (
      <MessageEventsContext.Provider value={{ connected, subscribe }}>
        {children}
      </MessageEventsContext.Provider>
    );
  }

  return {
    Provider,
    /** Nombre d'abonnés actuels. */
    listenerCount: () => listeners.size,
    emit: (event: MessageFeedEvent) =>
      act(() => {
        for (const listener of [...listeners]) listener(event);
      }),
  };
}
