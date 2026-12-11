/**
 * Signal de la messagerie en temps réel (`GET /api/messages/events`, contrat dans
 * docs/api-reference.md, « Messagerie en temps réel »). Un signal ne porte que des identifiants,
 * jamais de texte ni d'auteur de message : le client relit par les routes existantes, qui
 * appliquent toutes les règles d'accès. Seul `typing` est affiché d'après le signal lui-même.
 */
export type MessageSignal =
  /** Quelque chose a changé dans la conversation 1 à 1 avec `peerId`. */
  | { type: 'conversation'; peerId: string }
  /** Quelque chose a changé dans ce groupe (message, modification, suppression, événement). */
  | { type: 'group'; groupId: string }
  /** La liste des groupes du joueur a changé sans message lisible par lui (ajout, départ). */
  | { type: 'groups' }
  /** `peerId` écrit dans la conversation 1 à 1. */
  | { type: 'typing'; peerId: string }
  /** `playerId` écrit dans le groupe `groupId`. */
  | { type: 'typing'; groupId: string; playerId: string };

/** Abonné d'un flux : appelé de façon synchrone à chaque signal destiné à son joueur. */
export type MessageSignalListener = (signal: MessageSignal) => void;

/**
 * Bus des signaux de la messagerie. Une seule instance de l'API écrit les messages : un bus en
 * mémoire du processus suffit. S'il y a un jour plusieurs instances, passer par
 * `LISTEN/NOTIFY`, comme `raid_changed` pour les défis collectifs.
 */
export interface IMessageEventBus {
  /**
   * Remet `signal` à tous les flux ouverts de chaque joueur de `playerIds` (doublons ignorés).
   * Ne lève jamais : l'erreur d'un abonné est journalisée sans priver les autres du signal.
   */
  publish(playerIds: readonly string[], signal: MessageSignal): void;

  /** Abonne un flux du joueur ; renvoie la fonction qui le désabonne (idempotente). */
  subscribe(playerId: string, listener: MessageSignalListener): () => void;
}
