import { randomUUID } from 'node:crypto';
import {
  activeAccountRestriction,
  toPublicPlayer,
  type PublicPlayer,
} from '../../../core/entities/player.js';
import type {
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
  actorId: string;
  createdAt: Date;
  readAt: Date | null;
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

  async list(recipientId: string, limit: number): Promise<PlayerNotification[]> {
    const players = this.visibleActors();
    return this.stored
      .filter((n) => n.recipientId === recipientId && players.has(n.actorId))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit)
      .map((n) => ({
        id: n.id,
        type: n.type,
        actor: players.get(n.actorId)!,
        createdAt: n.createdAt,
        read: n.readAt !== null,
        followingBack: this.social.isFollowing(recipientId, n.actorId),
      }));
  }

  async unreadCount(recipientId: string): Promise<number> {
    // Même filtre que la liste : la pastille ne compte pas une notification introuvable.
    const actors = this.visibleActors();
    return this.stored.filter(
      (n) => n.recipientId === recipientId && n.readAt === null && actors.has(n.actorId),
    ).length;
  }

  async setRead(recipientId: string, ids: string[] | undefined, read: boolean): Promise<void> {
    const wanted = ids ? new Set(ids) : null;
    // Même filtre que la liste : une notification masquée garde son état jusqu'à la levée de la sanction.
    const actors = this.visibleActors();
    for (const n of this.stored) {
      if (n.recipientId !== recipientId || !actors.has(n.actorId)) continue;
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
