import type { Pool } from 'pg';
import { avatarPath } from '../../../core/entities/player.js';
import type {
  GameNotification,
  INotificationRepository,
  NotificationType,
  PlayerNotification,
} from '../../../core/ports/notificationRepository.js';
import { restrictedAccountSql } from './accountRestriction.js';
import { isUuid } from './pgErrors.js';

interface NotificationRow {
  id: string;
  type: NotificationType;
  created_at: Date;
  read: boolean;
  following_back: boolean;
  payload: GameNotification['data'];
  actor_id: string | null;
  actor_username: string;
  actor_level: number;
  actor_experience: number;
  actor_created_at: Date;
  actor_avatar_updated_at: Date | null;
}

/**
 * Notification que son destinataire peut voir (alias `n`) : même règle pour la liste, la
 * pastille et la lecture. Un suivi est masqué tant que son auteur est restreint (banni ou
 * suspendu), sans être supprimé ; la clé étrangère garantit que cet auteur existe. Un événement
 * de jeu n'a pas d'auteur : un `actor_id` NULL ne trouve aucun joueur, il n'est jamais masqué.
 *
 * Pas de jointure interne sur l'auteur, qui écarterait tous les événements de jeu, ni de
 * `n.actor_id IS NULL OR EXISTS (auteur visible)` : sous un OR, PostgreSQL ne fait pas de
 * semi-jointure et, pour un joueur qui a beaucoup de notifications, relit tous les joueurs
 * visibles à chaque appel. L'anti-jointure ne lit que les comptes restreints, par l'index
 * partiel `players_account_status_idx`, ou sonde la clé primaire avant la limite.
 */
const VISIBLE_NOTIFICATION_SQL = `NOT EXISTS (SELECT 1 FROM players actor
                          WHERE actor.id = n.actor_id AND ${restrictedAccountSql('actor')})`;

function toNotification(row: NotificationRow): PlayerNotification {
  const base = { id: row.id, createdAt: row.created_at, read: row.read };
  if (row.type !== 'follow' || row.actor_id === null) {
    return { ...base, type: row.type, data: row.payload } as PlayerNotification;
  }
  return {
    ...base,
    type: 'follow',
    followingBack: row.following_back,
    actor: {
      id: row.actor_id,
      username: row.actor_username,
      level: row.actor_level,
      experience: row.actor_experience,
      createdAt: row.actor_created_at,
      avatarUrl: avatarPath(row.actor_id, row.actor_avatar_updated_at),
    },
  };
}

export class PgNotificationRepository implements INotificationRepository {
  constructor(private readonly pool: Pool) {}

  async upsertFollow(recipientId: string, actorId: string): Promise<void> {
    if (!isUuid(recipientId) || !isUuid(actorId) || recipientId === actorId) return;
    await this.pool.query(
      `INSERT INTO notifications (player_id, type, actor_id) VALUES ($1, 'follow', $2)
       ON CONFLICT (player_id, type, actor_id)
       DO UPDATE SET created_at = now(), read_at = NULL`,
      [recipientId, actorId],
    );
  }

  async removeFollow(recipientId: string, actorId: string): Promise<void> {
    if (!isUuid(recipientId) || !isUuid(actorId)) return;
    await this.pool.query(
      `DELETE FROM notifications WHERE player_id = $1 AND type = 'follow' AND actor_id = $2`,
      [recipientId, actorId],
    );
  }

  async addGameEvent(
    recipientId: string,
    notification: GameNotification,
    eventKey: string,
  ): Promise<void> {
    if (!isUuid(recipientId)) return;
    await this.pool.query(
      `INSERT INTO notifications (player_id, type, dedupe_key, payload) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [recipientId, notification.type, eventKey, notification.data],
    );
  }

  async list(recipientId: string, limit: number): Promise<PlayerNotification[]> {
    if (!isUuid(recipientId)) return [];
    // La jointure externe ne fait que lire l'auteur d'un suivi ; le filtre, avant la limite,
    // est celui de la pastille et de la lecture.
    const { rows } = await this.pool.query<NotificationRow>(
      `SELECT n.id, n.type, n.created_at, n.read_at IS NOT NULL AS read, n.payload,
              EXISTS (
                SELECT 1 FROM follows f
                 WHERE f.follower_id = n.player_id AND f.followed_id = n.actor_id
              ) AS following_back,
              p.id AS actor_id, p.username AS actor_username, p.level AS actor_level,
              p.experience AS actor_experience, p.created_at AS actor_created_at,
              p.avatar_updated_at AS actor_avatar_updated_at
         FROM notifications n
         LEFT JOIN players p ON p.id = n.actor_id
        WHERE n.player_id = $1
          AND ${VISIBLE_NOTIFICATION_SQL}
        ORDER BY n.created_at DESC
        LIMIT $2`,
      [recipientId, limit],
    );
    return rows.map(toNotification);
  }

  async unreadCount(recipientId: string): Promise<number> {
    if (!isUuid(recipientId)) return 0;
    // Même filtre que la liste : la pastille ne compte pas une notification introuvable.
    const { rows } = await this.pool.query<{ count: string }>(
      `SELECT COUNT(*) AS count
         FROM notifications n
        WHERE n.player_id = $1 AND n.read_at IS NULL
          AND ${VISIBLE_NOTIFICATION_SQL}`,
      [recipientId],
    );
    return Number(rows[0]?.count ?? 0);
  }

  async setRead(recipientId: string, ids: string[] | undefined, read: boolean): Promise<void> {
    if (!isUuid(recipientId)) return;
    const valid = ids?.filter(isUuid);
    if (valid?.length === 0) return;
    // WHERE n.player_id = destinataire : impossible de toucher aux notifications d'un autre joueur.
    // Même filtre que la liste : une notification masquée garde son état jusqu'à la levée de la sanction.
    await this.pool.query(
      `UPDATE notifications n
          SET read_at = CASE WHEN $2 THEN COALESCE(n.read_at, now()) END
        WHERE n.player_id = $1
          AND ${VISIBLE_NOTIFICATION_SQL}
          AND ($3::uuid[] IS NULL OR n.id = ANY($3::uuid[]))`,
      [recipientId, read, valid ?? null],
    );
  }
}
