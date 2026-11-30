import type { PublicPlayer } from '../entities/player.js';

/** Types de notification gérés (d'autres viendront : raids, succès…). */
export type NotificationType = 'follow';

/** Notification vue par son destinataire. */
export interface PlayerNotification {
  id: string;
  type: NotificationType;
  /** Joueur à l'origine de l'événement (celui qui suit). */
  actor: PublicPlayer;
  createdAt: Date;
  read: boolean;
  /** Le destinataire suit déjà l'auteur en retour. */
  followingBack: boolean;
}

export interface INotificationRepository {
  /** Crée « actor te suit », ou la ravive (non lue, datée de maintenant) si elle existe déjà. */
  upsertFollow(recipientId: string, actorId: string): Promise<void>;
  /** Retire « actor te suit » (l'auteur ne suit plus le destinataire). */
  removeFollow(recipientId: string, actorId: string): Promise<void>;
  /** Notifications du joueur, la plus récente en premier. */
  list(recipientId: string, limit: number): Promise<PlayerNotification[]>;
  unreadCount(recipientId: string): Promise<number>;
  /**
   * Marque lues (ou non lues) les notifications du joueur ; toutes si `ids` est absent.
   * Les identifiants qui ne lui appartiennent pas sont ignorés.
   */
  setRead(recipientId: string, ids: string[] | undefined, read: boolean): Promise<void>;
}
