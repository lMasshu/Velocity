import type { Pool, PoolClient } from 'pg';
import { avatarPath } from '../../../core/entities/player.js';
import type {
  IPrivateMessageRepository,
  InboxEntry,
  NewPrivateMessage,
  PrivateMessage,
  PrivateMessageDeletion,
  PrivateMessageEdit,
  PrivateMessageEditRefusal,
} from '../../../core/ports/privateMessageRepository.js';
import {
  decideMessageDeletion,
  decideMessageEdit,
  DELETED_MESSAGE_TEXT,
  REPLY_PREVIEW_LENGTH,
  type EditableMessage,
} from '../../../core/services/messageEditing.js';
import { visibleAccountSql } from './accountRestriction.js';
import { isUuid } from './pgErrors.js';

interface MessageRow {
  id: string;
  sender_id: string;
  /** `null` une fois supprimé. */
  body: string | null;
  created_at: Date;
  edited_at: Date | null;
  deleted: boolean;
  /** Message cité (`MESSAGE_COLUMNS`), tous `null` sans message cité. */
  quoted_id: string | null;
  quoted_sender_id: string | null;
  /** 160 premiers caractères, `null` s'il est supprimé. */
  quoted_body: string | null;
  quoted_deleted: boolean | null;
  /** Lu par le destinataire, sur les messages du lecteur de la conversation seulement. */
  seen?: boolean | null;
}

/** Issue d'une transaction : `commit` valide ses écritures, `rollback` les annule. */
type Outcome<T> = { commit: T } | { rollback: T };

const FOLLOW_PAIR = `
  (follower_id = $1 AND followed_id = $2)
  OR (follower_id = $2 AND followed_id = $1)
`;

const CONVERSATION_PAIR = `
  recipient_id IS NOT NULL
  AND LEAST(sender_id, recipient_id) = LEAST($1::uuid, $2::uuid)
  AND GREATEST(sender_id, recipient_id) = GREATEST($1::uuid, $2::uuid)
`;

/**
 * Colonnes d'un message `m` et de son message cité, sous les noms de `MessageRow`, à lire avec
 * `LEFT JOIN private_messages quoted ON quoted.id = m.reply_to_id`. Le message cité est toujours
 * de la même conversation (vérifié à l'envoi) : les deux joueurs le voient.
 */
function messageColumns(m: 'latest' | 'page' | 'message'): string {
  return `${m}.id, ${m}.sender_id, ${m}.body, ${m}.created_at, ${m}.edited_at,
          ${m}.deleted_at IS NOT NULL AS deleted,
          quoted.id AS quoted_id, quoted.sender_id AS quoted_sender_id,
          CASE WHEN quoted.deleted_at IS NULL THEN LEFT(quoted.body, ${REPLY_PREVIEW_LENGTH}) END AS quoted_body,
          quoted.deleted_at IS NOT NULL AS quoted_deleted`;
}

function toMessage(row: MessageRow): PrivateMessage {
  const base = { id: row.id, senderId: row.sender_id, createdAt: row.created_at };
  const seen = typeof row.seen === 'boolean' ? { seen: row.seen } : {};
  // Supprimé : texte de remplacement fixe, ni heure de modification ni message cité.
  if (row.deleted) {
    return { ...base, text: DELETED_MESSAGE_TEXT, editedAt: null, deleted: true, replyTo: null, ...seen };
  }
  if (row.body === null) throw new Error(`Message privé sans texte : ${row.id}`);

  let replyTo: PrivateMessage['replyTo'] = null;
  if (row.quoted_id !== null) {
    if (row.quoted_sender_id === null) throw new Error(`Message cité illisible : ${row.quoted_id}`);
    replyTo = {
      id: row.quoted_id,
      senderId: row.quoted_sender_id,
      text: row.quoted_body,
      deleted: row.quoted_deleted === true,
    };
  }
  return { ...base, text: row.body, editedAt: row.edited_at, deleted: false, replyTo, ...seen };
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
              ${messageColumns('latest')},
              latest.position::text AS position,
              (SELECT COUNT(*)::int FROM private_messages
                WHERE recipient_id = $1 AND sender_id = peer.id AND read_at IS NULL
                  AND deleted_at IS NULL) AS unread_count
         FROM follows outgoing
         JOIN follows incoming ON incoming.follower_id = outgoing.followed_id AND incoming.followed_id = $1
         JOIN players peer ON peer.id = outgoing.followed_id
         -- Dernier message non supprimé : un message supprimé disparaît sans trace, comme sur
         -- Instagram, et une conversation dont tout a été supprimé sort de la boîte.
         JOIN LATERAL (
           SELECT id, sender_id, LEFT(body, ${REPLY_PREVIEW_LENGTH}) AS body, created_at, position,
                  edited_at, deleted_at, reply_to_id
             FROM private_messages
             WHERE recipient_id IS NOT NULL
               AND LEAST(sender_id, recipient_id) = LEAST($1::uuid, peer.id)
              AND GREATEST(sender_id, recipient_id) = GREATEST($1::uuid, peer.id)
              AND deleted_at IS NULL
            ORDER BY position DESC LIMIT 1
         ) latest ON true
         LEFT JOIN private_messages quoted ON quoted.id = latest.reply_to_id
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
      // Un message supprimé avant d'être lu ne compte plus.
      `SELECT COUNT(*)::int AS count
         FROM private_messages message
         JOIN follows outgoing ON outgoing.follower_id = $1 AND outgoing.followed_id = message.sender_id
         JOIN follows incoming ON incoming.follower_id = message.sender_id AND incoming.followed_id = $1
         JOIN players sender ON sender.id = message.sender_id
        WHERE message.recipient_id = $1 AND message.read_at IS NULL AND message.deleted_at IS NULL
          AND ${visibleAccountSql('sender')}`,
      [playerId],
    );
    return rows[0].count;
  }

  async markRead(playerId: string, peerId: string, through: string): Promise<'marked' | 'unchanged' | 'forbidden' | 'not-found'> {
    const { rows } = await this.pool.query<{ allowed: boolean; found: boolean; changed: boolean }>(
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
         RETURNING 1
       )
       SELECT EXISTS (SELECT 1 FROM allowed) AS allowed, EXISTS (SELECT 1 FROM anchor) AS found,
              EXISTS (SELECT 1 FROM updated) AS changed`,
      [playerId, peerId, through],
    );
    if (!rows[0].allowed) return 'forbidden';
    if (!rows[0].found) return 'not-found';
    return rows[0].changed ? 'marked' : 'unchanged';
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
         SELECT id, sender_id, body, created_at, position, read_at, read_receipt,
                edited_at, deleted_at, reply_to_id
           FROM private_messages
          WHERE ${CONVERSATION_PAIR}
       )
       SELECT ${messageColumns('page')},
              CASE WHEN page.sender_id = $1 AND receipts.shown
                   THEN page.read_at IS NOT NULL AND page.read_receipt END AS seen
         FROM allowed
        CROSS JOIN receipts
         LEFT JOIN LATERAL (
           -- Les messages supprimés sortent de la page, mais le repère est cherché parmi tous :
           -- le plus ancien message chargé peut avoir été supprimé depuis.
           SELECT * FROM conversation
            WHERE deleted_at IS NULL
              AND ($3::uuid IS NULL OR position < (SELECT position FROM conversation WHERE id = $3))
            ORDER BY position DESC
            LIMIT $4
         ) page ON true
         LEFT JOIN private_messages quoted ON quoted.id = page.reply_to_id
        ORDER BY page.position DESC`,
      [playerId, peerId, before ?? null, limit],
    );
    if (rows.length === 0) return null;
    return rows.filter((row): row is MessageRow => row.id !== null).map(toMessage);
  }

  async send(input: NewPrivateMessage): Promise<PrivateMessage | 'forbidden' | 'conflict' | 'reply-unavailable'> {
    const { senderId, recipientId, clientMessageId, text } = input;
    const replyToId = input.replyToId ?? null;
    return this.transaction<PrivateMessage | 'forbidden' | 'conflict' | 'reply-unavailable'>(async (client) => {
      if (!(await this.lockPair(client, senderId, recipientId))) return { rollback: 'forbidden' };

      // Cible d'une réponse, vérifiée sous le verrou de la paire (une suppression le prend
      // aussi), sauf pour un réessai : son message déjà enregistré est comparé par l'INSERT.
      if (replyToId !== null && !(await this.hasSubmission(client, senderId, clientMessageId))) {
        // Un identifiant qui n'est pas un UUID ne désigne aucun message (la route le refuse avant).
        if (!isUuid(replyToId)) return { rollback: 'reply-unavailable' };
        const { rowCount } = await client.query(
          `SELECT 1 FROM private_messages WHERE id = $3 AND ${CONVERSATION_PAIR} AND deleted_at IS NULL`,
          [senderId, recipientId, replyToId],
        );
        if (!rowCount) return { rollback: 'reply-unavailable' };
      }

      // Même identifiant d'envoi : la mise à jour sans effet garde le message déjà enregistré
      // pour le même destinataire, le même texte et le même message cité, et ne renvoie aucune
      // ligne sinon (message modifié ou supprimé depuis compris : `body` a changé).
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO private_messages (sender_id, recipient_id, client_message_id, body, reply_to_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (sender_id, client_message_id) DO UPDATE SET body = EXCLUDED.body
           WHERE private_messages.recipient_id = EXCLUDED.recipient_id
             AND private_messages.body = EXCLUDED.body
             AND private_messages.reply_to_id IS NOT DISTINCT FROM EXCLUDED.reply_to_id
         RETURNING id`,
        [senderId, recipientId, clientMessageId, text, replyToId],
      );
      const [sent] = rows;
      if (!sent) return { rollback: 'conflict' };
      return { commit: await this.readMessage(client, sent.id) };
    });
  }

  async edit(request: PrivateMessageEdit): Promise<PrivateMessage | PrivateMessageEditRefusal> {
    const { playerId, peerId, messageId, text, now } = request;
    return this.transaction<PrivateMessage | PrivateMessageEditRefusal>(async (client) => {
      const located = await this.lockOwnable(client, playerId, peerId, messageId);
      if (typeof located === 'string') return { rollback: located };

      // Décision prise avec l'heure de Node, sur la ligne relue sous son verrou.
      const decision = decideMessageEdit(located, playerId, text, now);
      if (decision === 'not-own-message') return { rollback: 'message-not-found' };
      if (decision === 'message-deleted' || decision === 'edit-window-closed') return { rollback: decision };
      if (decision === 'edit') {
        await client.query('UPDATE private_messages SET body = $2, edited_at = $3 WHERE id = $1', [
          messageId,
          text,
          now,
        ]);
      }
      return { commit: await this.readMessage(client, messageId) };
    });
  }

  async remove(request: PrivateMessageDeletion): Promise<'deleted' | 'forbidden' | 'message-not-found'> {
    const { playerId, peerId, messageId, now } = request;
    return this.transaction<'deleted' | 'forbidden' | 'message-not-found'>(async (client) => {
      const located = await this.lockOwnable(client, playerId, peerId, messageId);
      if (typeof located === 'string') return { rollback: located };

      const decision = decideMessageDeletion(located, playerId);
      if (decision === 'not-own-message') return { rollback: 'message-not-found' };
      if (decision === 'already-deleted') return { rollback: 'deleted' };
      // Texte et message cité effacés de la base ; l'heure de modification reste.
      await client.query(
        'UPDATE private_messages SET body = NULL, reply_to_id = NULL, deleted_at = $2 WHERE id = $1',
        [messageId, now],
      );
      return { commit: 'deleted' };
    });
  }

  /**
   * Verrouille les deux suivis de la paire, comme l'envoi : les écritures d'une conversation se
   * suivent, et ses positions deviennent visibles dans l'ordre. `false` sans suivi réciproque.
   */
  private async lockPair(client: PoolClient, playerId: string, peerId: string): Promise<boolean> {
    const follows = await client.query(
      `SELECT 1 FROM follows WHERE ${FOLLOW_PAIR} ORDER BY follower_id FOR NO KEY UPDATE`,
      [playerId, peerId],
    );
    return follows.rowCount === 2;
  }

  /** Un envoi de ce joueur porte déjà cet identifiant. */
  private async hasSubmission(client: PoolClient, senderId: string, clientMessageId: string): Promise<boolean> {
    const { rowCount } = await client.query(
      'SELECT 1 FROM private_messages WHERE sender_id = $1 AND client_message_id = $2',
      [senderId, clientMessageId],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Début commun de la modification et de la suppression : verrou de la paire (`forbidden` sans
   * suivi réciproque), puis le message de la conversation relu `FOR UPDATE`. L'auteur est
   * vérifié ensuite par la règle du core.
   */
  private async lockOwnable(
    client: PoolClient,
    playerId: string,
    peerId: string,
    messageId: string,
  ): Promise<EditableMessage | 'forbidden' | 'message-not-found'> {
    if (!(await this.lockPair(client, playerId, peerId))) return 'forbidden';
    if (!isUuid(messageId)) return 'message-not-found';
    const { rows } = await client.query<{
      sender_id: string;
      body: string | null;
      created_at: Date;
      deleted_at: Date | null;
    }>(
      `SELECT sender_id, body, created_at, deleted_at
         FROM private_messages
        WHERE id = $3 AND ${CONVERSATION_PAIR}
          FOR UPDATE`,
      [playerId, peerId, messageId],
    );
    const [row] = rows;
    if (!row) return 'message-not-found';
    return { senderId: row.sender_id, body: row.body, createdAt: row.created_at, deletedAt: row.deleted_at };
  }

  /** Message relu dans la transaction qui vient de l'écrire, sans `seen`, comme l'envoi. */
  private async readMessage(client: PoolClient, messageId: string): Promise<PrivateMessage> {
    const { rows } = await client.query<MessageRow>(
      `SELECT ${messageColumns('message')}
         FROM private_messages message
         LEFT JOIN private_messages quoted ON quoted.id = message.reply_to_id
        WHERE message.id = $1`,
      [messageId],
    );
    const [row] = rows;
    if (!row) throw new Error(`Message privé illisible : ${messageId}`);
    return toMessage(row);
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<Outcome<T>>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const outcome = await work(client);
      if ('commit' in outcome) {
        await client.query('COMMIT');
        return outcome.commit;
      }
      await client.query('ROLLBACK');
      return outcome.rollback;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
