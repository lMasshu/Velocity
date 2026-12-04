import type { PublicPlayer } from '../entities/player.js';

/** Trophée cité par une notification. */
export interface NotifiedTrophy {
  id: string;
  name: string;
}

/** Événements de jeu notifiés (sans auteur) et leurs détails affichés. */
export type GameNotification =
  | { type: 'raid_started'; data: { raidId: string; bossName: string; national: boolean } }
  | { type: 'raid_defeated'; data: { raidId: string; bossName: string; xp: number } }
  | { type: 'quest_completed'; data: { questId: string; xp: number; trophies: NotifiedTrophy[] } }
  | { type: 'achievement'; data: { trophy: NotifiedTrophy } };

export type NotificationType = 'follow' | GameNotification['type'];

interface NotificationBase {
  id: string;
  createdAt: Date;
  read: boolean;
}

/** « X a commencé à te suivre ». */
export interface FollowNotification extends NotificationBase {
  type: 'follow';
  /** Joueur à l'origine de l'événement (celui qui suit). */
  actor: PublicPlayer;
  /** Le destinataire suit déjà l'auteur en retour. */
  followingBack: boolean;
}

/** Notification vue par son destinataire. */
export type PlayerNotification = FollowNotification | (NotificationBase & GameNotification);

export interface INotificationRepository {
  /** Crée « actor te suit », ou la ravive (non lue, datée de maintenant) si elle existe déjà. */
  upsertFollow(recipientId: string, actorId: string): Promise<void>;
  /** Retire « actor te suit » (l'auteur ne suit plus le destinataire). */
  removeFollow(recipientId: string, actorId: string): Promise<void>;
  /**
   * Notifie un événement de jeu. `eventKey` identifie l'événement (raid, quête, trophée) :
   * le même événement rejoué ne crée pas de seconde notification.
   */
  addGameEvent(recipientId: string, notification: GameNotification, eventKey: string): Promise<void>;
  /** Notifications du joueur, la plus récente en premier. */
  list(recipientId: string, limit: number): Promise<PlayerNotification[]>;
  unreadCount(recipientId: string): Promise<number>;
  /**
   * Marque lues (ou non lues) les notifications du joueur ; toutes si `ids` est absent.
   * Les identifiants qui ne lui appartiennent pas sont ignorés.
   */
  setRead(recipientId: string, ids: string[] | undefined, read: boolean): Promise<void>;
}
