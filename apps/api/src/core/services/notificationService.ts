import type { AchievementRepository } from '../ports/achievementRepository.js';
import type {
  GameNotification,
  INotificationRepository,
  NotifiedTrophy,
  PlayerNotification,
} from '../ports/notificationRepository.js';
import { newlyUnlockedAchievements, type AchievementFacts } from './achievements.js';
import type { DailyQuest, DailyQuestRepository } from './dailyQuest.js';

/** Notifications renvoyées par défaut et au maximum. */
export const NOTIFICATIONS_DEFAULT_LIMIT = 30;
export const NOTIFICATIONS_MAX_LIMIT = 50;

export interface NotificationInbox {
  notifications: PlayerNotification[];
  /** Total des non lues visibles, y compris au-delà de la page renvoyée (pastille de la cloche). */
  unreadCount: number;
}

export class NotificationService {
  constructor(
    private readonly notifications: INotificationRepository,
    /** Sans dépôt de trophées, aucun trophée n'est signalé. */
    private readonly achievements?: AchievementRepository,
    /** Une notification perdue ne doit jamais faire échouer l'événement qui la déclenche. */
    private readonly onError: (error: unknown) => void = (error) =>
      console.error('Notification non enregistrée', error),
  ) {}

  async inbox(playerId: string, limit = NOTIFICATIONS_DEFAULT_LIMIT): Promise<NotificationInbox> {
    const capped = Math.min(Math.max(1, Math.trunc(limit)), NOTIFICATIONS_MAX_LIMIT);
    const [notifications, unreadCount] = await Promise.all([
      this.notifications.list(playerId, capped),
      this.notifications.unreadCount(playerId),
    ]);
    return { notifications, unreadCount };
  }

  /**
   * Marque lues ou non lues ses propres notifications visibles, toutes si `ids` est absent :
   * le suivi d'un auteur sanctionné garde son état (voir `INotificationRepository.setRead`).
   */
  async setRead(playerId: string, ids: string[] | undefined, read: boolean): Promise<number> {
    await this.notifications.setRead(playerId, ids, read);
    return this.notifications.unreadCount(playerId);
  }

  /**
   * Exécute `event` (sauvegarde d'une sortie, fin de quête…) et renvoie les trophées
   * dont il a atteint l'objectif. Une erreur de lecture des trophées n'en signale aucun.
   */
  async withUnlockedTrophies<T>(
    playerId: string,
    event: () => Promise<T>,
  ): Promise<{ result: T; trophies: NotifiedTrophy[] }> {
    const before = await this.readFacts(playerId);
    const result = await event();
    const after = before && await this.readFacts(playerId);
    return { result, trophies: before && after ? newlyUnlockedAchievements(before, after) : [] };
  }

  /** « Trophée débloqué » pour chaque trophée atteint par une sortie. */
  async trophiesUnlocked(playerId: string, trophies: NotifiedTrophy[]): Promise<void> {
    for (const trophy of trophies) {
      await this.add(playerId, { type: 'achievement', data: { trophy } }, trophy.id);
    }
  }

  /** « Quête terminée », avec l'XP créditée et les trophées qu'elle a débloqués. */
  async questCompleted(
    playerId: string,
    quest: Pick<DailyQuest, 'id' | 'rewardXp'>,
    trophies: NotifiedTrophy[],
  ): Promise<void> {
    await this.add(
      playerId,
      { type: 'quest_completed', data: { questId: quest.id, xp: quest.rewardXp ?? 0, trophies } },
      quest.id,
    );
  }

  private async add(playerId: string, notification: GameNotification, eventKey: string) {
    try {
      await this.notifications.addGameEvent(playerId, notification, eventKey);
    } catch (error) {
      this.onError(error);
    }
  }

  private async readFacts(playerId: string): Promise<AchievementFacts | null> {
    if (!this.achievements) return null;
    try {
      return await this.achievements.readFacts(playerId);
    } catch (error) {
      this.onError(error);
      return null;
    }
  }
}

/**
 * Quêtes qui notifient leur réussite, quel que soit le chemin (preuve GPS envoyée par
 * l'appli ou nage importée d'une montre). L'abandon ne notifie rien.
 */
export function notifyingQuestRepository(
  repo: DailyQuestRepository,
  notifier: NotificationService,
): DailyQuestRepository {
  return {
    get: (playerId, day, id) => repo.get(playerId, day, id),
    findSwimAttempt: (playerId, day, startedAt, endedAt) =>
      repo.findSwimAttempt(playerId, day, startedAt, endedAt),
    start: (playerId, quest) => repo.start(playerId, quest),
    async finish(playerId, quest, status, now) {
      if (status !== 'completed') return repo.finish(playerId, quest, status, now);
      const { result: finished, trophies } = await notifier.withUnlockedTrophies(
        playerId,
        () => repo.finish(playerId, quest, status, now),
      );
      if (finished) await notifier.questCompleted(playerId, quest, trophies);
      return finished;
    },
  };
}
