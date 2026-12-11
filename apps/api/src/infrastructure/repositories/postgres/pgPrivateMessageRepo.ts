import type { Pool } from 'pg';
import { avatarPath } from '../../../core/entities/player.js';
import type {
  IPrivateMessageRepository,
  InboxEntry,
  NewPrivateMessage,
  PrivateMessage,
} from '../../../core/ports/privateMessageRepository.js';
import { visibleAccountSql } from './accountRestriction.js';

interface MessageRow {
  id: string;
  sender_id: string;
  body: string;
  created_at: Date;
  /** Lu par le destinataire, sur les messages du lecteur de la conversation seulement. */
  seen?: boolean | null;
}

const FOLLOW_PAIR = `
  (follower_id = $1 AND followed_id = $2)
  OR (follower_id = $2 AND followed_id = $1)
`;

const CONVERSATION_PAIR = `
  recipient_id IS NOT NULL
  AND LEAST(sender_id, recipient_id) = LEAST($1::uuid, $2::uuid)
  AND GREATEST(sender_id, recipient_id) = GREATEST($1::uuid, $2::uuid)
`;

function toMessage(row: MessageRow): PrivateMessage {
  const message = { id: row.id, senderId: row.sender_id, text: row.body, createdAt: row.created_at };
  return typeof row.seen === 'boolean' ? { ...message, seen: row.seen } : message;
}

export class PgPrivateMessageRepository implements IPrivateMessageRepository {
  constructor(private readonly pool: Pool) {}

  async inbox(playerId: string, before: string | undefined, limit: number): Promise<InboxEntry[]> {
    const { rows } = await this.pool.query<MessageRow & {
      peer_id: string;
      username: string;
      avatar_updated_at: Date | null;
      equipped_frame: string | null;
      unread_count: number;
      position: string;
    }>(
      `SELECT peer.id AS peer_id, peer.username, peer.avatar_updated_at, peer.equipped_frame,
              latest.id, latest.sender_id, LEFT(latest.body, 160) AS body, latest.created_at,
              latest.position::text AS position,
              (SELECT COUNT(*)::int FROM private_messages
                WHERE recipient_id = $1 AND sender_id = peer.id AND read_at IS NULL) AS unread_count
         FROM follows outgoing
         JOIN follows incoming ON incoming.follower_id = outgoing.followed_id AND incoming.followed_id = $1
         JOIN players peer ON peer.id = outgoing.followed_id
         JOIN LATERAL (
           SELECT id, sender_id, body, created_at, position FROM private_messages
             WHERE recipient_id IS NOT NULL
               AND LEAST(sender_id, recipient_id) = LEAST($1::uuid, peer.id)
              AND GREATEST(sender_id, recipient_id) = GREATEST($1::uuid, peer.id)
            ORDER BY position DESC LIMIT 1
         ) latest ON true
        WHERE outgoing.follower_id = $1
           AND ${visibleAccountSql('peer')}
           AND ($2::bigint IS NULL OR latest.position < $2::bigint)
        ORDER BY latest.position DESC
        LIMIT $3`,
      [playerId, before ?? null, limit],
    );
    return rows.map((row) => ({
      position: row.position,
      conversation: {
        peer: {
          id: row.peer_id,
          username: row.username,
          avatarUrl: avatarPath(row.peer_id, row.avatar_updated_at),
          equippedFrame: row.equipped_frame,
        },
        lastMessage: toMessage(row),
        unreadCount: row.unread_count,
      },
    }));
  }

  async countUnread(playerId: string): Promise<number> {
    const { rows } = await this.pool.query<{ count: number }>(
      // Même filtre que la boîte de réception : la pastille égale la somme des non-lus visibles.
      `SELECT COUNT(*)::int AS count
         FROM private_messages message
         JOIN follows outgoing ON outgoing.follower_id = $1 AND outgoing.followed_id = message.sender_id
         JOIN follows incoming ON incoming.follower_id = message.sender_id AND incoming.followed_id = $1
         JOIN players sender ON sender.id = message.sender_id
        WHERE message.recipient_id = $1 AND message.read_at IS NULL
          AND ${visibleAccountSql('sender')}`,
      [playerId],
    );
    return rows[0].count;
  }

  async markRead(playerId: string, peerId: string, through: string): Promise<'marked' | 'forbidden' | 'not-found'> {
    const { rows } = await this.pool.query<{ allowed: boolean; found: boolean }>(
      `WITH allowed AS (
         SELECT 1 FROM follows WHERE ${FOLLOW_PAIR} HAVING COUNT(*) = 2
       ), anchor AS (
         SELECT position FROM private_messages WHERE id = $3 AND ${CONVERSATION_PAIR}
       ), receipts AS (
         SELECT bool_and(read_receipts) AS shown FROM players WHERE id IN ($1, $2)
       ), updated AS (
         -- Les réglages « Vu » des deux joueurs sont figés à la lecture : lu pendant que l'un
         -- des deux l'avait coupé, jamais « Vu », même une fois rallumé (#222).
         UPDATE private_messages message SET read_at = now(), read_receipt = receipts.shown
           FROM allowed, anchor, receipts
          WHERE message.recipient_id = $1 AND message.sender_id = $2
            AND message.read_at IS NULL AND message.position <= anchor.position
       )
       SELECT EXISTS (SELECT 1 FROM allowed) AS allowed, EXISTS (SELECT 1 FROM anchor) AS found`,
      [playerId, peerId, through],
    );
    if (!rows[0].allowed) return 'forbidden';
    return rows[0].found ? 'marked' : 'not-found';
  }

  async list(
    playerId: string,
    peerId: string,
    before: string | undefined,
    limit: number,
  ): Promise<PrivateMessage[] | null> {
    const { rows } = await this.pool.query<MessageRow | { id: null }>(
      `WITH allowed AS (
         SELECT 1 FROM follows WHERE ${FOLLOW_PAIR} HAVING COUNT(*) = 2
       ), receipts AS (
         -- « Vu » réciproque (#222) : seulement si les deux joueurs l'ont laissé actif.
         SELECT bool_and(read_receipts) AS shown FROM players WHERE id IN ($1, $2)
       ), conversation AS NOT MATERIALIZED (
         SELECT id, sender_id, body, created_at, position, read_at, read_receipt
           FROM private_messages
          WHERE ${CONVERSATION_PAIR}
       )
       SELECT page.id, page.sender_id, page.body, page.created_at,
              CASE WHEN page.sender_id = $1 AND receipts.shown
                   THEN page.read_at IS NOT NULL AND page.read_receipt END AS seen
         FROM allowed
        CROSS JOIN receipts
         LEFT JOIN LATERAL (
           SELECT * FROM conversation
            WHERE $3::uuid IS NULL OR position < (SELECT position FROM conversation WHERE id = $3)
            ORDER BY position DESC
            LIMIT $4
         ) page ON true
        ORDER BY page.position DESC`,
      [playerId, peerId, before ?? null, limit],
    );
    if (rows.length === 0) return null;
    return rows.filter((row): row is MessageRow => row.id !== null).map(toMessage);
  }

  async send(input: NewPrivateMessage): Promise<PrivateMessage | 'forbidden' | 'conflict'> {
    const { senderId, recipientId, clientMessageId, text } = input;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Sérialise les envois de cette paire pour que les positions soient visibles dans l’ordre.
      const follows = await client.query(
        `SELECT 1 FROM follows WHERE ${FOLLOW_PAIR} ORDER BY follower_id FOR NO KEY UPDATE`,
        [senderId, recipientId],
      );
      if (follows.rowCount !== 2) {
        await client.query('ROLLBACK');
        return 'forbidden';
      }

      const { rows } = await client.query<MessageRow>(
        `INSERT INTO private_messages (sender_id, recipient_id, client_message_id, body)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (sender_id, client_message_id) DO UPDATE SET body = EXCLUDED.body
           WHERE private_messages.recipient_id = EXCLUDED.recipient_id
             AND private_messages.body = EXCLUDED.body
         RETURNING id, sender_id, body, created_at`,
        [senderId, recipientId, clientMessageId, text],
      );
      await client.query('COMMIT');
      return rows[0] ? toMessage(rows[0]) : 'conflict';
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
