import type {
  IMessageEventBus,
  MessageSignal,
  MessageSignalListener,
} from '../../core/ports/messageEvents.js';

/**
 * Bus des signaux de la messagerie, en mémoire du processus : l'API est la seule à écrire les
 * messages. Chaque joueur peut avoir plusieurs flux (plusieurs appareils), chacun son abonné.
 */
export class InMemoryMessageEventBus implements IMessageEventBus {
  /** Joueur → abonnés de ses flux ouverts. */
  private readonly listeners = new Map<string, Set<MessageSignalListener>>();

  constructor(
    private readonly logError: (message: string, error: unknown) => void = (message, error) =>
      console.error(message, error),
  ) {}

  publish(playerIds: readonly string[], signal: MessageSignal): void {
    for (const playerId of new Set(playerIds)) {
      // Copie : un abonné qui se désabonne pendant la remise ne fait sauter personne.
      for (const listener of [...(this.listeners.get(playerId) ?? [])]) {
        try {
          listener(signal);
        } catch (error) {
          this.logError('Remise d’un signal de messagerie impossible', error);
        }
      }
    }
  }

  subscribe(playerId: string, listener: MessageSignalListener): () => void {
    // Un objet par abonnement : le même abonné inscrit deux fois reste deux flux distincts.
    const subscription: MessageSignalListener = (signal) => listener(signal);
    const playerListeners = this.listeners.get(playerId) ?? new Set<MessageSignalListener>();
    playerListeners.add(subscription);
    this.listeners.set(playerId, playerListeners);

    return () => {
      const current = this.listeners.get(playerId);
      if (!current?.delete(subscription)) return;
      if (current.size === 0) this.listeners.delete(playerId);
    };
  }

  /** Flux abonnés pour ce joueur (tests et diagnostic). */
  subscriberCount(playerId: string): number {
    return this.listeners.get(playerId)?.size ?? 0;
  }
}
