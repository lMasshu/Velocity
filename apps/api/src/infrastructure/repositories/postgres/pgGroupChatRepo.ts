import type { ClientBase, Pool, PoolClient } from 'pg';
import type {
  GroupChatDetails,
  GroupChatMessage,
  GroupChatMessageType,
  GroupChatPlayer,
  GroupChatSummary,
} from '../../../core/entities/groupChat.js';
import { avatarPath, type PublicPlayer } from '../../../core/entities/player.js';
import type {
  GroupChatAddition,
  GroupChatAdditionRefusal,
  GroupChatCreationRefusal,
  GroupChatDeparture,
  GroupChatMessageDeletion,
  GroupChatMessageEdit,
  GroupChatMessageEditRefusal,
  GroupChatPageRequest,
  GroupChatReader,
  GroupChatReadMark,
  GroupChatRename,
  IGroupChatRepository,
  NewGroupChat,
  NewGroupChatMessage,
} from '../../../core/ports/groupChatRepository.js';
import {
  exceedsGroupChatCapacity,
  GROUP_CHAT_PREVIEW_LENGTH,
  GROUP_CHAT_PREVIEW_MEMBERS,
  hasReachedGroupChatLimit,
  isSameGroupChatCreation,
  toGroupChatMessage,
  toGroupChatPreview,
  toGroupChatReply,
} from '../../../core/services/groupChatRules.js';
import {
  decideMessageDeletion,
  decideMessageEdit,
  REPLY_PREVIEW_LENGTH,
  type EditableMessage,
} from '../../../core/services/messageEditing.js';
import { restrictedAccountSql, visibleAccountSql } from './accountRestriction.js';
import { isUuid } from './pgErrors.js';
import { PUBLIC_COLUMNS, toPublicPlayer, type PublicPlayerRow } from './pgSocialRepo.js';

type Db = Pick<ClientBase, 'query'>;

/** Issue d'une transaction : `commit` valide ses écritures, `rollback` les annule. */
type Outcome<T> = { commit: T } | { rollback: T };

/** Verrou de la ligne `group_chats` : `FOR UPDATE` pour un départ, qui peut supprimer le groupe. */
type GroupLock = 'FOR UPDATE' | 'FOR NO KEY UPDATE';

// Fragments SQL : colonnes, alias et paramètres sont toujours écrits en dur dans ce fichier,
// jamais tirés d'une donnée reçue. Ils sont vérifiés quand même, comme dans accountRestriction.ts.
const SQL_COLUMN = /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/;
const SQL_ALIAS = /^[a-z_][a-z0-9_]*$/;
const SQL_PARAM = /^\$[1-9][0-9]*$/;

function checked(fragment: string, pattern: RegExp): string {
  if (!pattern.test(fragment)) throw new Error(`Fragment SQL invalide : ${fragment}`);
  return fragment;
}

/**
 * Joueur `column` visible du lecteur `reader` (paramètre uuid) : le lecteur lui-même, ou un
 * joueur ni dans `hidden` (paramètre uuid[], blocages dans les deux sens) ni restreint par la
 * modération. Miroir de `isGroupChatMessageVisible` (core/services/groupChatRules.ts). Le
 * `NOT EXISTS` sur `restrictedAccountSql` lit l'index partiel des comptes restreints sans relire
 * la fiche de chaque joueur : jamais de jointure interne ni de `OR EXISTS` sur un joueur visible.
 */
function visiblePlayerSql(column: string, reader: string, hidden: string): string {
  const player = checked(column, SQL_COLUMN);
  const readerId = checked(reader, SQL_PARAM);
  const hiddenIds = checked(hidden, SQL_PARAM);
  return `(${player} = ${readerId}
           OR (NOT (${player} = ANY(${hiddenIds}::uuid[]))
               AND NOT EXISTS (SELECT 1 FROM players restricted
                                WHERE restricted.id = ${player}
                                  AND ${restrictedAccountSql('restricted')})))`;
}

/**
 * Message `message` (alias de `group_chat_messages`) visible du lecteur : son auteur et, pour
 * `member_added`, le joueur ajouté sont visibles (`visiblePlayerSql`). À placer avant toute
 * limite. L'historique (position au moins égale à l'arrivée du lecteur) se filtre à part.
 */
function visibleMessageSql(message: string, reader: string, hidden: string): string {
  const alias = checked(message, SQL_ALIAS);
  return `(${visiblePlayerSql(`${alias}.sender_id`, reader, hidden)}
           AND (${alias}.target_id IS NULL
                OR ${visiblePlayerSql(`${alias}.target_id`, reader, hidden)}))`;
}

/**
 * Message `message` non lu du membre `membership` (alias de `group_chat_members`, ligne du
 * lecteur `reader`) : un message `text` d'un autre membre, visible, du même groupe, au-delà de
 * son filigrane. Miroir de `isUnreadGroupChatMessage`. La contrainte
 * `group_chat_members_positions_check` garantit `last_read_position >= joined_position` : rien
 * d'antérieur à l'arrivée n'est compté. Sert au compte d'un groupe (`listGroups`) et au total de
 * `countUnread`, par l'index `(group_id, position DESC)`.
 *
 * Écrit sans `visibleMessageSql` : un message `text` n'a jamais de cible (contrainte
 * `group_chat_messages_content_check`) et son auteur n'est pas le lecteur, donc seule la
 * visibilité de l'auteur compte, sans l'exception du lecteur. Le `NOT EXISTS` reste ainsi au
 * premier niveau des conditions, où PostgreSQL en fait une anti-jointure qui ne lit que les
 * comptes restreints (index partiel `players_account_status_idx`), au lieu d'une sous-requête par
 * message : ce compte est relu toutes les 5 s par chaque application ouverte.
 */
function unreadMessageSql(message: string, membership: string, reader: string, hidden: string): string {
  const alias = checked(message, SQL_ALIAS);
  const member = checked(membership, SQL_ALIAS);
  const readerId = checked(reader, SQL_PARAM);
  const hiddenIds = checked(hidden, SQL_PARAM);
  return `(${alias}.group_id = ${member}.group_id
           AND ${alias}.position > ${member}.last_read_position
           AND ${alias}.type = 'text'
           AND ${alias}.deleted_at IS NULL
           AND ${alias}.sender_id <> ${readerId}
           AND NOT (${alias}.sender_id = ANY(${hiddenIds}::uuid[]))
           AND NOT EXISTS (SELECT 1 FROM players restricted
                            WHERE restricted.id = ${alias}.sender_id
                              AND ${restrictedAccountSql('restricted')}))`;
}

/** Joueurs de `ids` (paramètre uuid[]) qui existent, ne sont pas dans `hidden` et ne sont pas restreints. */
function visiblePlayerCountSql(ids: string, hidden: string): string {
  return `(SELECT count(*)::int
             FROM players p
            WHERE p.id = ANY(${checked(ids, SQL_PARAM)}::uuid[])
              AND NOT (p.id = ANY(${checked(hidden, SQL_PARAM)}::uuid[]))
              AND ${visibleAccountSql('p')})`;
}

/** Joueurs de `ids` (paramètre uuid[]) qui suivent `player` (paramètre uuid) et qu'il suit. */
function mutualFriendCountSql(player: string, ids: string): string {
  const playerId = checked(player, SQL_PARAM);
  return `(SELECT count(*)::int
             FROM unnest(${checked(ids, SQL_PARAM)}::uuid[]) AS chosen(id)
            WHERE EXISTS (SELECT 1 FROM follows f
                           WHERE f.follower_id = ${playerId} AND f.followed_id = chosen.id)
              AND EXISTS (SELECT 1 FROM follows f
                           WHERE f.follower_id = chosen.id AND f.followed_id = ${playerId}))`;
}

/** Plus grand nombre de groupes parmi les joueurs de `ids` (paramètre uuid[]), 0 sans appartenance. */
function maxGroupCountSql(ids: string): string {
  return `(SELECT COALESCE(max(counts.group_count), 0)::int
             FROM (SELECT count(*) AS group_count
                     FROM group_chat_members
                    WHERE player_id = ANY(${checked(ids, SQL_PARAM)}::uuid[])
                    GROUP BY player_id) counts)`;
}

/** Colonnes de `group_chat_messages` que lit `messageViewSql`. */
type MessageColumn =
  | 'id'
  | 'type'
  | 'body'
  | 'created_at'
  | 'edited_at'
  | 'deleted_at'
  | 'sender_id'
  | 'target_id'
  | 'reply_to_id';

/**
 * Colonnes d'un message, de ses joueurs et de son message cité, sous les noms de `MessageRow`,
 * et les jointures qui les lisent. `column` donne l'expression de chaque colonne du message
 * (`page.body`, `s.latest_body`…). Le message cité est jugé pour le lecteur `reader`
 * (paramètre uuid), arrivé à la position `joined` (colonne), avec ses joueurs masqués `hidden`
 * (paramètre uuid[]) : miroir de `isGroupChatQuotedVisible`, mêmes filtres que la lecture.
 * Indisponible, ni son auteur ni son texte ne sont lus (`CASE` et jointure conditionnelle).
 */
function messageViewSql(
  column: (name: MessageColumn) => string,
  joined: string,
  reader: string,
  hidden: string,
): { columns: string; joins: string } {
  const c = (name: MessageColumn) => checked(column(name), SQL_COLUMN);
  const joinedPosition = checked(joined, SQL_COLUMN);
  return {
    columns: `${c('id')} AS message_id, ${c('type')} AS message_type, ${c('body')} AS message_body,
              ${c('created_at')} AS message_created_at, ${c('edited_at')} AS message_edited_at,
              ${c('deleted_at')} IS NOT NULL AS message_deleted,
              sender.id AS sender_id, sender.username AS sender_username,
              sender.avatar_updated_at AS sender_avatar_updated_at,
              sender.equipped_frame AS sender_equipped_frame,
              target.id AS target_id, target.username AS target_username,
              target.avatar_updated_at AS target_avatar_updated_at,
              target.equipped_frame AS target_equipped_frame,
              quoted.id AS quoted_id, COALESCE(quoted_view.visible, false) AS quoted_visible,
              quoted.deleted_at IS NOT NULL AS quoted_deleted,
              CASE WHEN quoted_view.visible THEN LEFT(quoted.body, ${REPLY_PREVIEW_LENGTH}) END AS quoted_body,
              quoted_sender.id AS quoted_sender_id, quoted_sender.username AS quoted_sender_username,
              quoted_sender.avatar_updated_at AS quoted_sender_avatar_updated_at,
              quoted_sender.equipped_frame AS quoted_sender_equipped_frame`,
    joins: `LEFT JOIN players sender ON sender.id = ${c('sender_id')}
            LEFT JOIN players target ON target.id = ${c('target_id')}
            LEFT JOIN group_chat_messages quoted ON quoted.id = ${c('reply_to_id')}
            LEFT JOIN LATERAL (
              SELECT (quoted.position >= ${joinedPosition}
                      AND ${visibleMessageSql('quoted', reader, hidden)}) AS visible
            ) quoted_view ON quoted.id IS NOT NULL
            LEFT JOIN players quoted_sender ON quoted_view.visible AND quoted_sender.id = quoted.sender_id`,
  };
}

/**
 * Message, ses joueurs et son message cité, sous les noms que lit `toMessage`. Les champs sont
 * nuls quand le message vient d'une jointure externe sans ligne (groupe sans message visible).
 */
interface MessageRow {
  message_id: string | null;
  message_type: GroupChatMessageType | null;
  message_body: string | null;
  message_created_at: Date | null;
  message_edited_at: Date | null;
  message_deleted: boolean | null;
  sender_id: string | null;
  sender_username: string | null;
  sender_avatar_updated_at: Date | null;
  sender_equipped_frame: string | null;
  target_id: string | null;
  target_username: string | null;
  target_avatar_updated_at: Date | null;
  target_equipped_frame: string | null;
  quoted_id: string | null;
  quoted_visible: boolean | null;
  quoted_deleted: boolean | null;
  quoted_body: string | null;
  quoted_sender_id: string | null;
  quoted_sender_username: string | null;
  quoted_sender_avatar_updated_at: Date | null;
  quoted_sender_equipped_frame: string | null;
}

interface SummaryRow extends MessageRow {
  group_id: string;
  group_name: string | null;
  member_count: number;
  unread_count: number;
  preview_id: string | null;
  preview_username: string | null;
  preview_avatar_updated_at: Date | null;
  preview_equipped_frame: string | null;
}

interface DetailsRow extends PublicPlayerRow {
  group_id: string;
  group_name: string | null;
  group_created_at: Date;
  joined_at: Date;
}

/** Joueur réduit (`avatarPath`), ou `null` sans ligne. */
function groupChatPlayer(
  id: string | null,
  username: string | null,
  avatarUpdatedAt: Date | null,
  equippedFrame: string | null,
): GroupChatPlayer | null {
  if (id === null || username === null) return null;
  return { id, username, avatarUrl: avatarPath(id, avatarUpdatedAt), equippedFrame };
}

/** Message construit par `toGroupChatMessage`, comme dans le dépôt en mémoire. */
function toMessage(row: MessageRow): GroupChatMessage {
  const sender = groupChatPlayer(row.sender_id, row.sender_username, row.sender_avatar_updated_at, row.sender_equipped_frame);
  if (row.message_id === null || row.message_type === null || row.message_created_at === null || !sender) {
    throw new Error(`Message de groupe illisible : ${row.message_id ?? 'sans identifiant'}`);
  }
  const replyTo =
    row.quoted_id === null
      ? null
      : toGroupChatReply({
          id: row.quoted_id,
          sender: groupChatPlayer(
            row.quoted_sender_id,
            row.quoted_sender_username,
            row.quoted_sender_avatar_updated_at,
            row.quoted_sender_equipped_frame,
          ),
          body: row.quoted_body,
          deleted: row.quoted_deleted === true,
          visible: row.quoted_visible === true,
        });
  return toGroupChatMessage({
    id: row.message_id,
    type: row.message_type,
    sender,
    target: groupChatPlayer(row.target_id, row.target_username, row.target_avatar_updated_at, row.target_equipped_frame),
    body: row.message_body,
    createdAt: row.message_created_at,
    editedAt: row.message_edited_at,
    deleted: row.message_deleted === true,
    replyTo,
  });
}

/** Identifiants reçus d'un autre dépôt : un identifiant qui n'est pas un UUID ne masque personne. */
function uuidList(ids: readonly string[]): string[] {
  return ids.filter(isUuid);
}

/**
 * Discussions de groupe en PostgreSQL (`group_chats`, `group_chat_members`,
 * `group_chat_messages`). Garanties détaillées dans `core/ports/groupChatRepository.ts`.
 *
 * Toute écriture sur un groupe existant est une transaction qui commence par le verrou de sa
 * ligne (`lockGroup`), dans une instruction antérieure à l'INSERT qui appelle la séquence de
 * `position`, puis relit sous ce verrou l'appartenance et l'effectif. Seul le repère de lecture
 * s'en passe : une instruction qui n'écrit que la ligne du membre. Viennent ensuite, pour
 * une appartenance à créer, les verrous consultatifs des joueurs (`lockPlayers`, plafond de
 * 100 groupes), jamais suivis d'un verrou de groupe. Aucun verrou explicite sur `players` ni
 * sur `follows`. Unicité par `INSERT … ON CONFLICT … RETURNING`, jamais en attrapant 23505.
 * Les positions (BIGINT) restent en SQL : aucune n'est lue en JavaScript.
 */
export class PgGroupChatRepository implements IGroupChatRepository {
  constructor(private readonly pool: Pool) {}

  async listMutualFriends(playerId: string, hiddenIds: readonly string[]): Promise<PublicPlayer[]> {
    if (!isUuid(playerId)) return [];
    // mine : « je le suis » (clé primaire) ; back : « il me suit ».
    const { rows } = await this.pool.query<PublicPlayerRow>(
      `SELECT ${PUBLIC_COLUMNS}
         FROM follows mine
         JOIN follows back ON back.follower_id = mine.followed_id AND back.followed_id = mine.follower_id
         JOIN players p ON p.id = mine.followed_id
        WHERE mine.follower_id = $1
          AND NOT (p.id = ANY($2::uuid[]))
          AND ${visibleAccountSql('p')}
        ORDER BY lower(p.username), p.id`,
      [playerId, uuidList(hiddenIds)],
    );
    return rows.map(toPublicPlayer);
  }

  async listGroups(playerId: string, hiddenIds: readonly string[]): Promise<GroupChatSummary[]> {
    if (!isUuid(playerId)) return [];
    // Une ligne par membre d'aperçu (trois au plus, une ligne sans aperçu sinon), regroupées par
    // groupe dans l'ordre d'activité : une seule instruction, donc un seul instantané pour le
    // compte des membres, leur aperçu, le dernier message et les non-lus.
    const latest = messageViewSql((column) => `s.latest_${column}`, 's.joined_position', '$1', '$2');
    const { rows } = await this.pool.query<SummaryRow>(
      `WITH mine AS (
         SELECT m.group_id, m.joined_position, m.last_read_position
           FROM group_chat_members m
          WHERE m.player_id = $1
       ),
       summaries AS (
         SELECT g.id AS group_id, g.name AS group_name, mine.joined_position,
                COALESCE(latest.position, mine.joined_position) AS activity,
                (SELECT count(*)::int
                   FROM group_chat_members vm
                  WHERE vm.group_id = g.id
                    AND ${visiblePlayerSql('vm.player_id', '$1', '$2')}) AS member_count,
                (SELECT count(*)::int
                   FROM group_chat_messages unread
                  WHERE ${unreadMessageSql('unread', 'mine', '$1', '$2')}) AS unread_count,
                latest.id AS latest_id, latest.type AS latest_type,
                LEFT(latest.body, $3) AS latest_body, latest.created_at AS latest_created_at,
                latest.edited_at AS latest_edited_at, latest.deleted_at AS latest_deleted_at,
                latest.sender_id AS latest_sender_id, latest.target_id AS latest_target_id,
                latest.reply_to_id AS latest_reply_to_id
           FROM mine
           JOIN group_chats g ON g.id = mine.group_id
           -- Dernier message visible de son historique, événements compris. Un message supprimé
           -- disparaît sans trace, comme sur Instagram : l'aperçu reprend le précédent.
           LEFT JOIN LATERAL (
             SELECT msg.id, msg.position, msg.type, msg.sender_id, msg.target_id, msg.body, msg.created_at,
                    msg.edited_at, msg.deleted_at, msg.reply_to_id
               FROM group_chat_messages msg
              WHERE msg.group_id = mine.group_id
                AND msg.position >= mine.joined_position
                AND msg.deleted_at IS NULL
                AND ${visibleMessageSql('msg', '$1', '$2')}
              ORDER BY msg.position DESC
              LIMIT 1
           ) latest ON true
       )
       SELECT s.group_id, s.group_name, s.member_count, s.unread_count,
              ${latest.columns},
              preview.id AS preview_id, preview.username AS preview_username,
              preview.avatar_updated_at AS preview_avatar_updated_at,
              preview.equipped_frame AS preview_equipped_frame
         FROM summaries s
         ${latest.joins}
         -- Trois autres membres visibles au plus, par pseudo puis identifiant.
         LEFT JOIN LATERAL (
           SELECT p.id, p.username, p.avatar_updated_at, p.equipped_frame
             FROM group_chat_members om
             JOIN players p ON p.id = om.player_id
            WHERE om.group_id = s.group_id
              AND om.player_id <> $1
              AND ${visiblePlayerSql('om.player_id', '$1', '$2')}
            ORDER BY lower(p.username), p.id
            LIMIT $4
         ) preview ON true
        ORDER BY s.activity DESC, s.group_id, lower(preview.username), preview.id`,
      [playerId, uuidList(hiddenIds), GROUP_CHAT_PREVIEW_LENGTH, GROUP_CHAT_PREVIEW_MEMBERS],
    );

    const summaries: GroupChatSummary[] = [];
    for (const row of rows) {
      let summary = summaries.at(-1);
      if (summary?.id !== row.group_id) {
        summary = {
          id: row.group_id,
          name: row.group_name,
          memberCount: row.member_count,
          members: [],
          lastMessage: row.message_id === null ? null : toGroupChatPreview(toMessage(row)),
          unreadCount: row.unread_count,
        };
        summaries.push(summary);
      }
      const member = groupChatPlayer(row.preview_id, row.preview_username, row.preview_avatar_updated_at, row.preview_equipped_frame);
      if (member) summary.members.push(member);
    }
    return summaries;
  }

  async countUnread(playerId: string, hiddenIds: readonly string[]): Promise<number> {
    if (!isUuid(playerId)) return 0;
    // Une seule instruction : ses appartenances (index player_id), puis dans chaque groupe les
    // messages au-delà de son filigrane (index (group_id, position DESC)), filtres avant le compte.
    const { rows } = await this.pool.query<{ unread: number }>(
      `SELECT count(*)::int AS unread
         FROM group_chat_members mine
         JOIN group_chat_messages unread ON ${unreadMessageSql('unread', 'mine', '$1', '$2')}
        WHERE mine.player_id = $1`,
      [playerId, uuidList(hiddenIds)],
    );
    return rows[0]?.unread ?? 0;
  }

  create(request: NewGroupChat): Promise<GroupChatDetails | GroupChatCreationRefusal> {
    type Result = GroupChatDetails | GroupChatCreationRefusal;
    return this.transaction<Result>(async (client) => {
      // 1. Deux créations du même créateur, ou qui touchent un même joueur, se suivent.
      await this.lockPlayers(client, [request.creatorId, ...request.memberIds]);

      // 2. Réessai : comparé au groupe déjà créé, sans autre contrôle ni écriture.
      const retried = await this.retriedCreation(client, request);
      if (retried !== null) return { rollback: retried };

      // 3 à 5. Une seule lecture, après les verrous : chaque contrôle porte sur toute la liste.
      const refusal = await this.creationRefusal(client, request);
      if (refusal) return { rollback: refusal };

      // 6. Le groupe, son événement `created`, puis les membres arrivés par cet événement.
      const { rows: groups } = await client.query<{ id: string }>(
        `INSERT INTO group_chats (name, created_by, client_group_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (created_by, client_group_id) DO NOTHING
         RETURNING id`,
        [request.name, request.creatorId, request.clientGroupId],
      );
      const [group] = groups;
      // Impossible sous le verrou du créateur : relu par prudence plutôt que d'en créer un second.
      if (!group) return { rollback: (await this.retriedCreation(client, request)) ?? 'creation-conflict' };

      await client.query(
        `WITH created AS (
           INSERT INTO group_chat_messages (group_id, sender_id, type, body)
           VALUES ($1, $2, 'created', $3)
           RETURNING position, created_at
         )
         INSERT INTO group_chat_members (group_id, player_id, added_by, joined_position, last_read_position, joined_at)
         SELECT $1, member.id, NULLIF($2::uuid, member.id), created.position, created.position, created.created_at
           FROM created
          CROSS JOIN unnest($4::uuid[]) AS member(id)`,
        [group.id, request.creatorId, request.name, [request.creatorId, ...request.memberIds]],
      );

      const details = await this.readDetails(client, group.id, request.creatorId, request.hiddenIds);
      if (!details) throw new Error(`Groupe créé illisible : ${group.id}`);
      return { commit: details };
    });
  }

  findDetails(reader: GroupChatReader): Promise<GroupChatDetails | null> {
    return this.readDetails(this.pool, reader.groupId, reader.playerId, reader.hiddenIds);
  }

  async rename(request: GroupChatRename): Promise<'renamed' | 'unchanged' | 'group-not-found'> {
    if (!isUuid(request.groupId) || !isUuid(request.playerId)) return 'group-not-found';
    return this.transaction<'renamed' | 'unchanged' | 'group-not-found'>(async (client) => {
      const group = await this.lockGroup(client, request.groupId, 'FOR NO KEY UPDATE');
      if (!group || !(await this.isMember(client, request.groupId, request.playerId))) {
        return { rollback: 'group-not-found' };
      }
      // Égalité exacte avec le nom relu sous le verrou : aucun événement.
      if (group.name === request.name) return { rollback: 'unchanged' };

      await client.query('UPDATE group_chats SET name = $2 WHERE id = $1', [request.groupId, request.name]);
      await client.query(
        `INSERT INTO group_chat_messages (group_id, sender_id, type, body) VALUES ($1, $2, 'renamed', $3)`,
        [request.groupId, request.playerId, request.name],
      );
      return { commit: 'renamed' };
    });
  }

  async addMembers(request: GroupChatAddition): Promise<'added' | GroupChatAdditionRefusal> {
    if (!isUuid(request.groupId) || !isUuid(request.requesterId)) return 'group-not-found';
    return this.transaction<'added' | GroupChatAdditionRefusal>(async (client) => {
      // 1. Verrou du groupe, puis appartenance de l'auteur relue sous ce verrou.
      const group = await this.lockGroup(client, request.groupId, 'FOR NO KEY UPDATE');
      if (!group || !(await this.isMember(client, request.groupId, request.requesterId))) {
        return { rollback: 'group-not-found' };
      }

      // 2 à 5. Une seule lecture sous le verrou ; chaque contrôle porte sur toute la liste.
      const { rows: states } = await client.query<{
        visible_count: number;
        mutual_count: number;
        member_ids: string[];
        member_count: number;
      }>(
        `SELECT ${visiblePlayerCountSql('$3', '$4')} AS visible_count,
                ${mutualFriendCountSql('$2', '$3')} AS mutual_count,
                ARRAY(SELECT m.player_id::text
                        FROM group_chat_members m
                       WHERE m.group_id = $1 AND m.player_id = ANY($3::uuid[])) AS member_ids,
                (SELECT count(*)::int FROM group_chat_members m WHERE m.group_id = $1) AS member_count`,
        [request.groupId, request.requesterId, [...request.playerIds], uuidList(request.hiddenIds)],
      );
      const [state] = states;
      if (!state) throw new Error('État du groupe illisible');
      if (state.visible_count < request.playerIds.length) return { rollback: 'player-not-found' };
      if (state.mutual_count < request.playerIds.length) return { rollback: 'not-mutual-friend' };

      const members = new Set(state.member_ids);
      const newcomers = request.playerIds.filter((id) => !members.has(id.toLowerCase()));
      if (newcomers.length === 0) return { rollback: 'added' };
      // Toutes les appartenances comptent, joueurs masqués et comptes sanctionnés compris.
      if (exceedsGroupChatCapacity(state.member_count, newcomers.length)) return { rollback: 'group-full' };

      // 6. Plafond de 100 groupes, relu après les verrous consultatifs des nouveaux membres.
      await this.lockPlayers(client, newcomers);
      if (hasReachedGroupChatLimit(await this.maxGroupCount(client, newcomers))) {
        return { rollback: 'member-group-limit' };
      }

      // 7. Dans l'ordre de la requête : l'événement, puis l'appartenance qui part de lui.
      for (const newcomer of newcomers) {
        await client.query(
          `WITH added AS (
             INSERT INTO group_chat_messages (group_id, sender_id, type, target_id)
             VALUES ($1, $2, 'member_added', $3)
             RETURNING position, created_at
           )
           INSERT INTO group_chat_members (group_id, player_id, added_by, joined_position, last_read_position, joined_at)
           SELECT $1, $3, $2, added.position, added.position, added.created_at
             FROM added`,
          [request.groupId, request.requesterId, newcomer],
        );
      }
      return { commit: 'added' };
    });
  }

  async leave(request: GroupChatDeparture): Promise<'left' | 'deleted' | 'group-not-found'> {
    if (!isUuid(request.groupId) || !isUuid(request.playerId)) return 'group-not-found';
    return this.transaction<'left' | 'deleted' | 'group-not-found'>(async (client) => {
      // FOR UPDATE : le départ du dernier membre supprime la ligne du groupe.
      if (!(await this.lockGroup(client, request.groupId, 'FOR UPDATE'))) return { rollback: 'group-not-found' };

      const { rowCount } = await client.query(
        'DELETE FROM group_chat_members WHERE group_id = $1 AND player_id = $2',
        [request.groupId, request.playerId],
      );
      if (!rowCount) return { rollback: 'group-not-found' };

      // Relu après la suppression : membres masqués et comptes sanctionnés compris.
      const { rows } = await client.query<{ has_members: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM group_chat_members WHERE group_id = $1) AS has_members',
        [request.groupId],
      );
      if (!rows[0]?.has_members) {
        // Messages, événements et appartenances partent en cascade, sans événement.
        await client.query('DELETE FROM group_chats WHERE id = $1', [request.groupId]);
        return { commit: 'deleted' };
      }

      await client.query(
        `INSERT INTO group_chat_messages (group_id, sender_id, type) VALUES ($1, $2, 'member_left')`,
        [request.groupId, request.playerId],
      );
      return { commit: 'left' };
    });
  }

  async listMessages(request: GroupChatPageRequest): Promise<GroupChatMessage[] | null> {
    const { groupId, playerId, before, limit } = request;
    if (!isUuid(groupId) || !isUuid(playerId)) return null;
    // Un repère qui n'est pas un UUID ne désigne aucun message : page vide pour un membre.
    if (before !== undefined && !isUuid(before)) {
      return (await this.isMember(this.pool, groupId, playerId)) ? [] : null;
    }

    // Une seule instruction, donc un seul instantané pour l'appartenance, le repère et la page :
    // aucune ligne hors du groupe, une ligne vide pour un membre sans message visible, sinon une
    // ligne par message, du plus récent au plus ancien. Filtres de visibilité avant la limite.
    const view = messageViewSql((column) => `page.${column}`, 'mine.joined_position', '$2', '$4');
    const { rows } = await this.pool.query<MessageRow>(
      `SELECT ${view.columns}
         FROM group_chat_members mine
         LEFT JOIN LATERAL (
           SELECT msg.id, msg.position, msg.type, msg.body, msg.created_at, msg.sender_id, msg.target_id,
                  msg.reply_to_id, msg.edited_at, msg.deleted_at
             FROM group_chat_messages msg
            WHERE msg.group_id = $1
              AND msg.position >= mine.joined_position
              -- Messages supprimés hors de la page, sans trace.
              AND msg.deleted_at IS NULL
              -- Repère cherché dans le groupe sans filtre de visibilité (#123) ni de suppression
              -- (le plus ancien message chargé peut avoir été supprimé depuis) : inconnu, page vide.
              AND ($3::uuid IS NULL
                   OR msg.position < (SELECT anchor.position
                                        FROM group_chat_messages anchor
                                       WHERE anchor.id = $3 AND anchor.group_id = $1))
              AND ${visibleMessageSql('msg', '$2', '$4')}
            ORDER BY msg.position DESC
            LIMIT $5
         ) page ON true
         ${view.joins}
        WHERE mine.group_id = $1 AND mine.player_id = $2
        ORDER BY page.position DESC`,
      [groupId, playerId, before ?? null, uuidList(request.hiddenIds), limit],
    );
    if (rows.length === 0) return null;
    return rows.filter((row) => row.message_id !== null).map(toMessage);
  }

  async send(
    message: NewGroupChatMessage,
  ): Promise<GroupChatMessage | 'group-not-found' | 'message-conflict' | 'reply-unavailable'> {
    const { groupId, senderId, clientMessageId, text } = message;
    const replyToId = message.replyToId ?? null;
    const hiddenIds = uuidList(message.hiddenIds ?? []);
    if (!isUuid(groupId) || !isUuid(senderId)) return 'group-not-found';
    type Result = GroupChatMessage | 'group-not-found' | 'message-conflict' | 'reply-unavailable';
    return this.transaction<Result>(async (client) => {
      // Verrou du groupe AVANT l'INSERT qui appelle la séquence : les positions d'un groupe
      // deviennent visibles dans l'ordre, et aucun filigrane ne dépasse un message validé plus
      // tard. L'appartenance est relue sous ce verrou, réessai après un départ compris.
      const group = await this.lockGroup(client, groupId, 'FOR NO KEY UPDATE');
      if (!group || !(await this.isMember(client, groupId, senderId))) return { rollback: 'group-not-found' };

      // Cible d'une réponse, vérifiée sous le verrou du groupe (une suppression le prend aussi),
      // sauf pour un réessai : son message déjà enregistré est comparé par l'INSERT qui suit.
      if (replyToId !== null && !(await this.hasSubmission(client, senderId, clientMessageId))) {
        if (!(await this.isValidReplyTarget(client, groupId, senderId, replyToId, hiddenIds))) {
          return { rollback: 'reply-unavailable' };
        }
      }

      // Même identifiant d'envoi : la mise à jour sans effet garde le message déjà enregistré
      // (même id, même date) pour le même groupe, le même texte et le même message cité, et ne
      // renvoie aucune ligne sinon (message modifié ou supprimé depuis compris).
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO group_chat_messages (group_id, sender_id, type, client_message_id, body, reply_to_id)
         VALUES ($1, $2, 'text', $3, $4, $5)
         ON CONFLICT (sender_id, client_message_id) DO UPDATE SET body = EXCLUDED.body
           WHERE group_chat_messages.group_id = EXCLUDED.group_id
             AND group_chat_messages.body = EXCLUDED.body
             AND group_chat_messages.reply_to_id IS NOT DISTINCT FROM EXCLUDED.reply_to_id
         RETURNING id`,
        [groupId, senderId, clientMessageId, text, replyToId],
      );
      const [sent] = rows;
      if (!sent) return { rollback: 'message-conflict' };
      return { commit: await this.readMessage(client, groupId, sent.id, senderId, hiddenIds) };
    });
  }

  async editMessage(request: GroupChatMessageEdit): Promise<GroupChatMessage | GroupChatMessageEditRefusal> {
    const { groupId, playerId, messageId, text, now } = request;
    if (!isUuid(groupId) || !isUuid(playerId)) return 'group-not-found';
    return this.transaction<GroupChatMessage | GroupChatMessageEditRefusal>(async (client) => {
      const located = await this.lockOwnable(client, groupId, playerId, messageId);
      if (located === 'group-not-found' || located === 'own-message-not-found') return { rollback: located };

      // Décision prise avec l'heure de Node, sur la ligne relue sous son verrou.
      const decision = decideMessageEdit(located, playerId, text, now);
      if (decision === 'not-own-message') return { rollback: 'own-message-not-found' };
      if (decision === 'message-deleted' || decision === 'edit-window-closed') return { rollback: decision };
      if (decision === 'edit') {
        await client.query('UPDATE group_chat_messages SET body = $2, edited_at = $3 WHERE id = $1', [
          messageId,
          text,
          now,
        ]);
      }
      return { commit: await this.readMessage(client, groupId, messageId, playerId, uuidList(request.hiddenIds)) };
    });
  }

  async deleteMessage(
    request: GroupChatMessageDeletion,
  ): Promise<'deleted' | 'group-not-found' | 'own-message-not-found'> {
    const { groupId, playerId, messageId, now } = request;
    if (!isUuid(groupId) || !isUuid(playerId)) return 'group-not-found';
    return this.transaction<'deleted' | 'group-not-found' | 'own-message-not-found'>(async (client) => {
      const located = await this.lockOwnable(client, groupId, playerId, messageId);
      if (located === 'group-not-found' || located === 'own-message-not-found') return { rollback: located };

      const decision = decideMessageDeletion(located, playerId);
      if (decision === 'not-own-message') return { rollback: 'own-message-not-found' };
      if (decision === 'already-deleted') return { rollback: 'deleted' };
      // Texte et message cité effacés de la base ; l'heure de modification reste.
      await client.query(
        'UPDATE group_chat_messages SET body = NULL, reply_to_id = NULL, deleted_at = $2 WHERE id = $1',
        [messageId, now],
      );
      return { commit: 'deleted' };
    });
  }

  async markRead(request: GroupChatReadMark): Promise<'marked' | 'group-not-found' | 'message-not-found'> {
    const { groupId, playerId, through } = request;
    if (!isUuid(groupId) || !isUuid(playerId)) return 'group-not-found';
    // Un repère qui n'est pas un UUID ne désigne aucun message.
    if (!isUuid(through)) {
      return (await this.isMember(this.pool, groupId, playerId)) ? 'message-not-found' : 'group-not-found';
    }

    // Une seule instruction, sans verrou du groupe : appartenance, repère cherché dans son
    // historique sans filtre de visibilité (#123), puis filigrane au plus haut. La ligne n'est
    // réécrite que si le filigrane avance ; deux repères simultanés se suivent sur elle et le
    // plus récent l'emporte, quel que soit l'ordre.
    const { rows } = await this.pool.query<{ is_member: boolean; found: boolean }>(
      `WITH mine AS (
         SELECT m.joined_position
           FROM group_chat_members m
          WHERE m.group_id = $1 AND m.player_id = $2
       ), anchor AS (
         SELECT msg.position
           FROM group_chat_messages msg
           JOIN mine ON msg.position >= mine.joined_position
          WHERE msg.id = $3 AND msg.group_id = $1
       ), marked AS (
         UPDATE group_chat_members m
            SET last_read_position = GREATEST(m.last_read_position, anchor.position)
           FROM anchor
          WHERE m.group_id = $1 AND m.player_id = $2
            AND m.last_read_position < anchor.position
       )
       SELECT EXISTS (SELECT 1 FROM mine) AS is_member, EXISTS (SELECT 1 FROM anchor) AS found`,
      [groupId, playerId, through],
    );
    const [state] = rows;
    if (!state?.is_member) return 'group-not-found';
    return state.found ? 'marked' : 'message-not-found';
  }

  async signalRecipients(groupId: string, authorId: string): Promise<string[]> {
    const rows = await this.signalRecipientRows(groupId, authorId);
    return rows.map((row) => row.player_id);
  }

  async typingRecipients(groupId: string, authorId: string): Promise<string[] | null> {
    const rows = await this.signalRecipientRows(groupId, authorId);
    if (!rows.some((row) => row.player_id === authorId)) return null;
    // `read_receipts` vaut déjà faux pour tout le monde si l'auteur a coupé son « Vu ».
    return rows.filter((row) => row.player_id !== authorId && row.read_receipts).map((row) => row.player_id);
  }

  /**
   * Membres qui voient l'auteur, vus depuis chacun d'eux (miroir de `visiblePlayerSql`), en une
   * requête : blocage dans un sens ou l'autre lu par la clé primaire de `player_blocks`, comptes
   * restreints en `NOT EXISTS` sur l'index partiel. Le contrôle de l'auteur ne dépend d'aucune
   * ligne : PostgreSQL l'évalue une fois. L'auteur se voit lui-même (blocage de soi interdit).
   * `read_receipts` : « Vu » actif chez le membre ET chez l'auteur (même `bool_and` que la
   * lecture 1 à 1), lu par la clé primaire de `players` pour chacune des 25 lignes au plus.
   */
  private async signalRecipientRows(
    groupId: string,
    authorId: string,
  ): Promise<{ player_id: string; read_receipts: boolean }[]> {
    if (!isUuid(groupId) || !isUuid(authorId)) return [];
    const { rows } = await this.pool.query<{ player_id: string; read_receipts: boolean }>(
      `SELECT m.player_id,
              COALESCE((SELECT bool_and(p.read_receipts) FROM players p WHERE p.id IN (m.player_id, $2)), false)
                AS read_receipts
         FROM group_chat_members m
        WHERE m.group_id = $1
          AND NOT EXISTS (SELECT 1 FROM player_blocks b
                           WHERE b.blocker_id = m.player_id AND b.blocked_id = $2)
          AND NOT EXISTS (SELECT 1 FROM player_blocks b
                           WHERE b.blocker_id = $2 AND b.blocked_id = m.player_id)
          AND NOT EXISTS (SELECT 1 FROM players restricted
                           WHERE restricted.id = m.player_id
                             AND ${restrictedAccountSql('restricted')})
          AND NOT EXISTS (SELECT 1 FROM players author
                           WHERE author.id = $2
                             AND ${restrictedAccountSql('author')})`,
      [groupId, authorId],
    );
    return rows;
  }

  /**
   * Détail vu par un membre : le lecteur en tête, puis les membres qu'il voit par pseudo (casse
   * ignorée) et identifiant. Aucune ligne, donc `null`, s'il n'est pas membre : le lecteur est
   * toujours visible de lui-même.
   */
  private async readDetails(
    db: Db,
    groupId: string,
    readerId: string,
    hiddenIds: readonly string[],
  ): Promise<GroupChatDetails | null> {
    if (!isUuid(groupId) || !isUuid(readerId)) return null;
    const { rows } = await db.query<DetailsRow>(
      `SELECT g.id AS group_id, g.name AS group_name, g.created_at AS group_created_at,
              m.joined_at, ${PUBLIC_COLUMNS}
         FROM group_chats g
         JOIN group_chat_members mine ON mine.group_id = g.id AND mine.player_id = $2
         JOIN group_chat_members m ON m.group_id = g.id
         JOIN players p ON p.id = m.player_id
        WHERE g.id = $1
          AND ${visiblePlayerSql('m.player_id', '$2', '$3')}
        ORDER BY m.player_id = $2 DESC, lower(p.username), p.id`,
      [groupId, readerId, uuidList(hiddenIds)],
    );
    const [first] = rows;
    if (!first) return null;
    return {
      id: first.group_id,
      name: first.group_name,
      createdAt: first.group_created_at,
      members: rows.map((row) => ({
        player: toPublicPlayer(row),
        joinedAt: row.joined_at,
        isMe: row.id === readerId,
      })),
    };
  }

  /**
   * Réessai d'une création : `null` sans groupe de ce créateur pour ce `clientGroupId` ; sinon le
   * détail actuel si le nom de l'événement `created` et les membres arrivés par lui, encore
   * membres, sont ceux de la requête (`isSameGroupChatCreation`), ou `creation-conflict`.
   */
  private async retriedCreation(
    db: Db,
    request: NewGroupChat,
  ): Promise<GroupChatDetails | 'creation-conflict' | null> {
    const { rows } = await db.query<{
      id: string;
      has_created: boolean;
      created_name: string | null;
      initial_member_ids: string[];
    }>(
      `SELECT g.id, created.id IS NOT NULL AS has_created, created.body AS created_name,
              ARRAY(SELECT m.player_id::text
                      FROM group_chat_members m
                     WHERE m.group_id = g.id AND m.joined_position = created.position) AS initial_member_ids
         FROM group_chats g
         LEFT JOIN group_chat_messages created ON created.group_id = g.id AND created.type = 'created'
        WHERE g.created_by = $1 AND g.client_group_id = $2`,
      [request.creatorId, request.clientGroupId],
    );
    const [existing] = rows;
    if (!existing) return null;
    if (
      !existing.has_created ||
      !isSameGroupChatCreation(request, { name: existing.created_name, memberIds: existing.initial_member_ids })
    ) {
      return 'creation-conflict';
    }
    return (await this.readDetails(db, existing.id, request.creatorId, request.hiddenIds)) ?? 'creation-conflict';
  }

  /** Premier refus d'une nouvelle création (étapes 3 à 5 du port), ou `null`. */
  private async creationRefusal(db: Db, request: NewGroupChat): Promise<GroupChatCreationRefusal | null> {
    const { rows } = await db.query<{
      visible_count: number;
      mutual_count: number;
      creator_group_count: number;
      member_group_count: number;
    }>(
      `SELECT ${visiblePlayerCountSql('$2', '$3')} AS visible_count,
              ${mutualFriendCountSql('$1', '$2')} AS mutual_count,
              (SELECT count(*)::int FROM group_chat_members WHERE player_id = $1) AS creator_group_count,
              ${maxGroupCountSql('$2')} AS member_group_count`,
      [request.creatorId, [...request.memberIds], uuidList(request.hiddenIds)],
    );
    const [state] = rows;
    if (!state) throw new Error('État de la création illisible');
    const chosen = request.memberIds.length;
    if (state.visible_count < chosen) return 'player-not-found';
    if (state.mutual_count < chosen) return 'not-mutual-friend';
    if (hasReachedGroupChatLimit(state.creator_group_count)) return 'creator-group-limit';
    if (hasReachedGroupChatLimit(state.member_group_count)) return 'member-group-limit';
    return null;
  }

  /**
   * Message relu par l'un des membres, comme dans sa page d'historique (`messageViewSql`) : le
   * sien, juste écrit ou modifié, dans la transaction qui l'écrit.
   */
  private async readMessage(
    db: Db,
    groupId: string,
    messageId: string,
    readerId: string,
    hiddenIds: string[],
  ): Promise<GroupChatMessage> {
    const view = messageViewSql((column) => `msg.${column}`, 'mine.joined_position', '$3', '$4');
    const { rows } = await db.query<MessageRow>(
      `SELECT ${view.columns}
         FROM group_chat_members mine
         JOIN group_chat_messages msg ON msg.id = $2 AND msg.group_id = mine.group_id
         ${view.joins}
        WHERE mine.group_id = $1 AND mine.player_id = $3`,
      [groupId, messageId, readerId, hiddenIds],
    );
    const [row] = rows;
    if (!row) throw new Error(`Message de groupe illisible : ${messageId}`);
    return toMessage(row);
  }

  /** Un envoi de ce joueur porte déjà cet identifiant, dans n'importe quel groupe. */
  private async hasSubmission(db: Db, senderId: string, clientMessageId: string): Promise<boolean> {
    if (!isUuid(clientMessageId)) return false;
    const { rowCount } = await db.query(
      'SELECT 1 FROM group_chat_messages WHERE sender_id = $1 AND client_message_id = $2',
      [senderId, clientMessageId],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Cible valable d'une réponse (miroir de `isValidGroupChatReplyTarget`) : message `text` non
   * supprimé du groupe, dans l'historique de l'auteur de la réponse, d'un joueur qu'il voit.
   */
  private async isValidReplyTarget(
    db: Db,
    groupId: string,
    senderId: string,
    replyToId: string,
    hiddenIds: string[],
  ): Promise<boolean> {
    if (!isUuid(replyToId)) return false;
    const { rowCount } = await db.query(
      `SELECT 1
         FROM group_chat_messages quoted
         JOIN group_chat_members mine ON mine.group_id = quoted.group_id AND mine.player_id = $3
        WHERE quoted.id = $1 AND quoted.group_id = $2
          AND quoted.type = 'text'
          AND quoted.deleted_at IS NULL
          AND quoted.position >= mine.joined_position
          AND ${visibleMessageSql('quoted', '$3', '$4')}`,
      [replyToId, groupId, senderId, hiddenIds],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Début commun de la modification et de la suppression : verrou du groupe, appartenance relue
   * sous ce verrou, puis le message relu `FOR UPDATE` s'il est un message `text` du groupe dans
   * l'historique du membre. L'auteur est vérifié ensuite par la règle du core.
   */
  private async lockOwnable(
    client: PoolClient,
    groupId: string,
    playerId: string,
    messageId: string,
  ): Promise<EditableMessage | 'group-not-found' | 'own-message-not-found'> {
    const group = await this.lockGroup(client, groupId, 'FOR NO KEY UPDATE');
    if (!group || !(await this.isMember(client, groupId, playerId))) return 'group-not-found';
    if (!isUuid(messageId)) return 'own-message-not-found';

    const { rows } = await client.query<{
      sender_id: string;
      body: string | null;
      created_at: Date;
      deleted_at: Date | null;
    }>(
      `SELECT msg.sender_id, msg.body, msg.created_at, msg.deleted_at
         FROM group_chat_messages msg
         JOIN group_chat_members mine ON mine.group_id = msg.group_id AND mine.player_id = $3
        WHERE msg.id = $2 AND msg.group_id = $1
          AND msg.type = 'text'
          AND msg.position >= mine.joined_position
          FOR UPDATE OF msg`,
      [groupId, messageId, playerId],
    );
    const [row] = rows;
    if (!row) return 'own-message-not-found';
    return { senderId: row.sender_id, body: row.body, createdAt: row.created_at, deletedAt: row.deleted_at };
  }

  /** Verrou du groupe, par lequel commence toute écriture sur un groupe existant ; `null` s'il n'existe pas. */
  private async lockGroup(client: PoolClient, groupId: string, lock: GroupLock): Promise<{ name: string } | null> {
    const { rows } = await client.query<{ name: string }>(`SELECT name FROM group_chats WHERE id = $1 ${lock}`, [
      groupId,
    ]);
    return rows[0] ?? null;
  }

  /** Appartenance actuelle, relue dans sa propre instruction (après le verrou du groupe). */
  private async isMember(db: Db, groupId: string, playerId: string): Promise<boolean> {
    const { rowCount } = await db.query('SELECT 1 FROM group_chat_members WHERE group_id = $1 AND player_id = $2', [
      groupId,
      playerId,
    ]);
    return (rowCount ?? 0) > 0;
  }

  /**
   * Verrous consultatifs transactionnels des joueurs (décision f : plafond de 100 groupes tenu
   * sous concurrence), par identifiant croissant. Le tableau est déjà trié : l'ordre tient que
   * PostgreSQL évalue la liste de sélection avant ou après le tri. Les identifiants en minuscules
   * se trient comme des UUID.
   */
  private async lockPlayers(client: PoolClient, playerIds: readonly string[]): Promise<void> {
    const ids = [...new Set(playerIds.map((id) => id.toLowerCase()))].sort();
    if (ids.length === 0) return;
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('group_chat_member:' || id::text, 0))
         FROM unnest($1::uuid[]) AS id
        ORDER BY id`,
      [ids],
    );
  }

  /** Plus grand nombre de groupes parmi ces joueurs, lu après leurs verrous consultatifs. */
  private async maxGroupCount(db: Db, playerIds: readonly string[]): Promise<number> {
    const { rows } = await db.query<{ group_count: number }>(`SELECT ${maxGroupCountSql('$1')} AS group_count`, [
      [...playerIds],
    ]);
    return rows[0]?.group_count ?? 0;
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<Outcome<T>>): Promise<T> {
    const client = await this.pool.connect();
    let discardClient = false;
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
      try {
        await client.query('ROLLBACK');
      } catch {
        discardClient = true;
      }
      throw error;
    } finally {
      client.release(discardClient);
    }
  }
}
