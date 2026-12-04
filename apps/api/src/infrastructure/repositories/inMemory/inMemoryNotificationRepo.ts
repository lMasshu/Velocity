import { randomUUID } from 'node:crypto';
import {
  activeAccountRestriction,
  toPublicPlayer,
  type PublicPlayer,
} from '../../../core/entities/player.js';
import type {
  GameNotification,
  INotificationRepository,
  NotificationType,
  PlayerNotification,
} from '../../../core/ports/notificationRepository.js';
import type { InMemoryPlayerRepository } from './inMemoryPlayerRepo.js';
import type { InMemorySocialRepository } from './inMemorySocialRepo.js';

interface StoredNotification {
  id: string;
  recipientId: string;
  type: NotificationType;
  /** Auteur d'un suivi ; absent pour un événement de jeu. */
  actorId?: string;
  game?: GameNotification;
  eventKey?: string;
  createdAt: Date;
  readAt: Date | null;
}

/**
 * Même règle qu'en PostgreSQL, pour la liste, la pastille et la lecture : un événement de jeu
 * n'a pas d'auteur et n'est jamais masqué ; un suivi l'est tant que son auteur est restreint.
 */
function isVisible(n: StoredNotification, visibleActors: ReadonlyMap<string, PublicPlayer>): boolean {
  return n.actorId === undefined || visibleActors.has(n.actorId);
}

/** Notifications en mémoire (tests et développement sans PostgreSQL). */
export class InMemoryNotificationRepository implements INotificationRepository {
  private readonly stored: StoredNotification[] = [];

  constructor(
    private readonly players: InMemoryPlayerRepository,
    private readonly social: InMemorySocialRepository,
  ) {}

  async upsertFollow(recipientId: string, actorId: string): Promise<void> {
    if (recipientId === actorId) return;
    const existing = this.findFollow(recipientId, actorId);
    if (existing) {
      existing.createdAt = new Date();
      existing.readAt = null;
      return;
    }
    this.stored.push({
      id: randomUUID(),
      recipientId,
      type: 'follow',
      actorId,
      createdAt: new Date(),
      readAt: null,
    });
  }

  async removeFollow(recipientId: string, actorId: string): Promise<void> {
    const existing = this.findFollow(recipientId, actorId);
    if (existing) this.stored.splice(this.stored.indexOf(existing), 1);
  }

  async addGameEvent(
    recipientId: string,
    notification: GameNotification,
    eventKey: string,
  ): Promise<void> {
    const exists = this.stored.some(
      (n) => n.recipientId === recipientId && n.type === notification.type && n.eventKey === eventKey,
    );
    if (exists) return;
    this.stored.push({
      id: randomUUID(),
      recipientId,
      type: notification.type,
      game: notification,
      eventKey,
      createdAt: new Date(),
      readAt: null,
    });
  }

  async list(recipientId: string, limit: number): Promise<PlayerNotification[]> {
    const players = this.visibleActors();
    return this.stored
      .filter((n) => n.recipientId === recipientId && isVisible(n, players))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit)
      .map((n): PlayerNotification => {
        const base = { id: n.id, createdAt: n.createdAt, read: n.readAt !== null };
        if (n.game) return { ...base, ...n.game };
        return {
          ...base,
          type: 'follow',
          actor: players.get(n.actorId!)!,
          followingBack: this.social.isFollowing(recipientId, n.actorId!),
        };
      });
  }

  async unreadCount(recipientId: string): Promise<number> {
    // Même filtre que la liste : la pastille ne compte pas une notification introuvable.
    const actors = this.visibleActors();
    return this.stored.filter(
      (n) => n.recipientId === recipientId && n.readAt === null && isVisible(n, actors),
    ).length;
  }

  async setRead(recipientId: string, ids: string[] | undefined, read: boolean): Promise<void> {
    const wanted = ids ? new Set(ids) : null;
    // Même filtre que la liste : une notification masquée garde son état jusqu'à la levée de la sanction.
    const actors = this.visibleActors();
    for (const n of this.stored) {
      if (n.recipientId !== recipientId || !isVisible(n, actors)) continue;
      if (wanted && !wanted.has(n.id)) continue;
      n.readAt = read ? (n.readAt ?? new Date()) : null;
    }
  }

  /** Auteurs affichables : un compte restreint (banni ou suspendu) est masqué, sans rien supprimer. */
  private visibleActors(): Map<string, PublicPlayer> {
    return new Map(
      this.players
        .all()
        .filter((p) => activeAccountRestriction(p) === null)
        .map((p) => [p.id, toPublicPlayer(p)]),
    );
  }

  private findFollow(recipientId: string, actorId: string): StoredNotification | undefined {
    return this.stored.find(
      (n) => n.recipientId === recipientId && n.type === 'follow' && n.actorId === actorId,
    );
  }
}
