import type { PublicPlayer } from '../entities/player.js';

export interface PrivateMessage {
  id: string;
  senderId: string;
  text: string;
  createdAt: Date;
}

export interface PrivateConversation {
  peer: Pick<PublicPlayer, 'id' | 'username' | 'avatarUrl'>;
  lastMessage: PrivateMessage;
  unreadCount: number;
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
   * est masquée avant `limit`, sans rien supprimer. Le repère `before` n'est pas filtré :
   * une page commencée reste valable si son pair est sanctionné entre-temps.
   */
  inbox(playerId: string, before: string | undefined, limit: number): Promise<PrivateConversation[]>;
  /** Messages reçus non lus des conversations que montre `inbox` (pair restreint exclu). */
  countUnread(playerId: string): Promise<number>;
  markRead(playerId: string, peerId: string, through: string): Promise<'marked' | 'forbidden' | 'not-found'>;

  /** Plus récents en premier. null si le suivi réciproque est absent. */
  list(
    playerId: string,
    peerId: string,
    before: string | undefined,
    limit: number,
  ): Promise<PrivateMessage[] | null>;

  /** Vérifie le suivi réciproque lors de l'écriture et dédoublonne les réessais. */
  send(message: NewPrivateMessage): Promise<PrivateMessage | 'forbidden' | 'conflict'>;
}
