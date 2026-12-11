import type { PublicPlayer } from '../entities/player.js';

export interface PrivateMessage {
  id: string;
  senderId: string;
  text: string;
  createdAt: Date;
  /**
   * « Vu » : lu par le destinataire. Renseigné par `list` seulement, sur les messages du
   * joueur qui lit la conversation ; jamais l'heure de lecture.
   */
  seen?: boolean;
}

export interface PrivateConversation {
  peer: Pick<PublicPlayer, 'id' | 'username' | 'avatarUrl' | 'equippedFrame'>;
  lastMessage: PrivateMessage;
  unreadCount: number;
}

export interface InboxEntry {
  conversation: PrivateConversation;
  /** Position interne du dernier message, conservée en chaîne pour le BIGINT. */
  position: string;
}

export interface NewPrivateMessage {
  senderId: string;
  recipientId: string;
  clientMessageId: string;
  text: string;
}

export interface IPrivateMessageRepository {
  /**
   * Conversations actives par dernier message décroissant. Celle avec un pair restreint
   * (banni, ou suspendu sans fin ou jusqu'à une date future, voir `activeAccountRestriction`)
   * est masquée avant `limit`, sans rien supprimer. `before` borne les positions
   * indépendamment du message ou de la conversation qui a servi de repère.
   */
  inbox(playerId: string, before: string | undefined, limit: number): Promise<InboxEntry[]>;
  /** Messages reçus non lus des conversations que montre `inbox` (pair restreint exclu). */
  countUnread(playerId: string): Promise<number>;
  markRead(playerId: string, peerId: string, through: string): Promise<'marked' | 'forbidden' | 'not-found'>;

  /** Plus récents en premier, `seen` sur les messages de `playerId`. null si le suivi réciproque est absent. */
  list(
    playerId: string,
    peerId: string,
    before: string | undefined,
    limit: number,
  ): Promise<PrivateMessage[] | null>;

  /** Vérifie le suivi réciproque lors de l'écriture et dédoublonne les réessais. */
  send(message: NewPrivateMessage): Promise<PrivateMessage | 'forbidden' | 'conflict'>;
}
