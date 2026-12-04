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
  /**
   * Notifications du joueur, la plus récente en premier. Celles dont l'auteur est restreint
   * (banni, ou suspendu sans fin ou jusqu'à une date future, voir `activeAccountRestriction`)
   * sont masquées avant `limit`, sans être supprimées : elles reviennent à la levée de la sanction.
   */
  list(recipientId: string, limit: number): Promise<PlayerNotification[]>;
  /** Non lues parmi celles que `list` peut montrer : un auteur restreint n'y compte pas. */
  unreadCount(recipientId: string): Promise<number>;
  /**
   * Marque lues (ou non lues) les notifications du joueur que `list` peut montrer ; toutes
   * celles-là si `ids` est absent. Les identifiants qui ne lui appartiennent pas sont ignorés.
   * Celle d'un auteur restreint garde son état, même nommée dans `ids` : elle revient telle
   * quelle à la levée de la sanction.
   */
  setRead(recipientId: string, ids: string[] | undefined, read: boolean): Promise<void>;
}
