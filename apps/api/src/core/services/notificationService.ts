import type {
  INotificationRepository,
  PlayerNotification,
} from '../ports/notificationRepository.js';

/** Notifications renvoyées par défaut et au maximum. */
export const NOTIFICATIONS_DEFAULT_LIMIT = 30;
export const NOTIFICATIONS_MAX_LIMIT = 50;

export interface NotificationInbox {
  notifications: PlayerNotification[];
  /** Total des non lues, y compris au-delà de la page renvoyée (pastille de la cloche). */
  unreadCount: number;
}

export class NotificationService {
  constructor(private readonly notifications: INotificationRepository) {}

  async inbox(playerId: string, limit = NOTIFICATIONS_DEFAULT_LIMIT): Promise<NotificationInbox> {
    const capped = Math.min(Math.max(1, Math.trunc(limit)), NOTIFICATIONS_MAX_LIMIT);
    const [notifications, unreadCount] = await Promise.all([
      this.notifications.list(playerId, capped),
      this.notifications.unreadCount(playerId),
    ]);
    return { notifications, unreadCount };
  }

  /** Marque lues ou non lues ses propres notifications (toutes si `ids` est absent). */
  async setRead(playerId: string, ids: string[] | undefined, read: boolean): Promise<number> {
    await this.notifications.setRead(playerId, ids, read);
    return this.notifications.unreadCount(playerId);
  }
}
