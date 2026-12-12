import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  GroupChatDetails,
  GroupChatMessage,
  GroupChatPlayer,
  GroupChatSummary,
} from '../../../core/entities/groupChat.js';
import type { Player } from '../../../core/entities/player.js';
import type { NewGroupChat } from '../../../core/ports/groupChatRepository.js';
import { GROUP_CHAT_MAX_GROUPS_PER_PLAYER, GROUP_CHAT_MAX_MEMBERS } from '../../../core/services/groupChatRules.js';
import { HIDDEN_SANCTIONS, SANCTION_KEYS, sanctionFor, type SanctionKey } from '../../../test/accountSanctions.js';
import { PgGroupChatRepository } from './pgGroupChatRepo.js';
import { PgModerationRepository } from './pgModerationRepo.js';
import { PgPlayerRepository } from './pgPlayerRepo.js';
import { PgSocialRepository } from './pgSocialRepo.js';

/**
 * Discussions de groupe sur une vraie base PostGIS (database/init.sql puis les migrations) :
 * verrou du groupe et verrous consultatifs sous concurrence, filtres par lecteur écrits en SQL,
 * suppressions en cascade. Sans TEST_DATABASE_URL, la suite est ignorée ; jamais une base
 * partagée ou de production.
 */
const url = process.env.TEST_DATABASE_URL;

const EMOJI = String.fromCodePoint(0x1f3c3);
/** Verrou de la ligne du groupe, pris par une autre transaction pour mettre les écritures en file. */
const LOCK_GROUP_ROW = 'SELECT 1 FROM group_chats WHERE id = $1 FOR UPDATE';
/** Verrou consultatif d'un joueur, le même que celui du dépôt (plafond de 100 groupes). */
const LOCK_PLAYER = `SELECT pg_advisory_xact_lock(hashtextextended('group_chat_member:' || $1::uuid::text, 0))`;
/**
 * Ligne d'un joueur verrouillée par une autre transaction : son envoi obtient sa position, puis
 * attend au contrôle de clé étrangère de `sender_id` (FOR KEY SHARE), verrou du groupe tenu.
 */
const LOCK_PLAYER_ROW = 'SELECT 1 FROM players WHERE id = $1 FOR UPDATE';
/** Appartenance verrouillée par une autre transaction : les repères de lecture l'attendent. */
const LOCK_MEMBERSHIP_ROW = 'SELECT 1 FROM group_chat_members WHERE group_id = $1 AND player_id = $2 FOR UPDATE';

interface EventRow {
  type: string;
  sender_id: string;
  target_id: string | null;
  body: string | null;
}

interface MembershipRow {
  player_id: string;
  added_by: string | null;
  /** Type et cible de l'événement d'arrivée, `null` s'il a disparu avec le compte de son auteur. */
  arrival_type: string | null;
  arrival_target: string | null;
  /** Filigrane posé sur l'arrivée. */
  reads_from_arrival: boolean;
  /** Heure d'arrivée égale à celle de l'événement. */
  joined_at_arrival: boolean | null;
  /** Arrivée au dernier événement du groupe. */
  joined_at_latest: boolean;
}

/** Issue d'un ajout ou d'une création, quand les deux se disputent le même verrou. */
type AdditionOrCreation =
  | Awaited<ReturnType<PgGroupChatRepository['addMembers']>>
  | Awaited<ReturnType<PgGroupChatRepository['create']>>;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const memberIds = (details: GroupChatDetails | null) => details?.members.map(({ player }) => player.id) ?? [];
/** Champs d'un message ni modifié, ni supprimé, ni réponse (et de tout événement). */
const PLAIN = { editedAt: null, deleted: false, replyTo: null };
const MINUTE = 60 * 1000;
const shortPlayer = (player: Player): GroupChatPlayer => ({ id: player.id, username: player.username, avatarUrl: null, equippedFrame: player.equippedFrame ?? null });

describe.skipIf(!url)('discussions de groupe en PostgreSQL', () => {
  let pool: pg.Pool;
  let groups: PgGroupChatRepository;
  let players: PgPlayerRepository;
  let social: PgSocialRepository;
  let moderation: PgModerationRepository;
  const tag = randomUUID().slice(0, 8);
  const emails = `%.${tag}@groupes.test`;
  /** Nom des sessions de ce lancement : seules leurs attentes de verrou sont comptées. */
  const applicationName = `stride-groupes-${tag}`;
  /** Groupes de ce lancement, y compris ceux dont le créateur a été supprimé. */
  const groupIds = new Set<string>();
  let counter = 0;

  beforeAll(() => {
    pool = new pg.Pool({ connectionString: url, max: 10, application_name: applicationName });
    groups = new PgGroupChatRepository(pool);
    players = new PgPlayerRepository(pool);
    social = new PgSocialRepository(pool);
    moderation = new PgModerationRepository(pool);
  });

  afterAll(async () => {
    // Les groupes d'abord (created_by passerait à NULL), puis les joueurs : suivis et blocages suivent.
    await pool.query(
      `DELETE FROM group_chats
        WHERE id = ANY($1::uuid[])
           OR created_by IN (SELECT id FROM players WHERE email LIKE $2)`,
      [[...groupIds], emails],
    );
    await pool.query('DELETE FROM players WHERE email LIKE $1', [emails]);
    await pool.end();
  });

  /** Joueur au pseudo `nom<n>_<tag>` : des initiales distinctes donnent l'ordre des listes. */
  async function newPlayer(name: string): Promise<Player> {
    counter += 1;
    return players.create({
      email: `${name}${counter}.${tag}@groupes.test`,
      username: `${name}${counter}_${tag}`,
      passwordHash: 'x',
      auth0Sub: null,
    });
  }

  async function befriend(player: Player, ...others: Player[]): Promise<void> {
    for (const other of others) {
      await social.follow(player.id, other.id);
      await social.follow(other.id, player.id);
    }
  }

  /** `count` joueurs créés en une requête, amis réciproques de `friendOf`. */
  async function friendsOf(friendOf: Player, count: number): Promise<string[]> {
    counter += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO players (username, email, password_hash)
       SELECT 'lot' || $1 || 'x' || g || '_' || $2, 'lot' || $1 || 'x' || g || '.' || $2 || '@groupes.test', 'x'
         FROM generate_series(1, $3::int) AS g
       RETURNING id`,
      [String(counter), tag, count],
    );
    const ids = rows.map(({ id }) => id);
    await pool.query(
      `INSERT INTO follows (follower_id, followed_id)
       SELECT $1::uuid, id FROM unnest($2::uuid[]) AS id
       UNION ALL
       SELECT id, $1::uuid FROM unnest($2::uuid[]) AS id`,
      [friendOf.id, ids],
    );
    return ids;
  }

  /** `count` groupes créés en une requête par `creator` avec `otherIds`, sans passer par le dépôt. */
  async function seedGroups(creator: Player, otherIds: string[], count: number): Promise<void> {
    const { rows } = await pool.query<{ id: string }>(
      `WITH seeded AS (
         INSERT INTO group_chats (name, created_by, client_group_id)
         SELECT 'Groupe ' || g, $1, gen_random_uuid() FROM generate_series(1, $3::int) AS g
         RETURNING id
       ), created AS (
         INSERT INTO group_chat_messages (group_id, sender_id, type, body)
         SELECT id, $1, 'created', 'Groupe' FROM seeded
         RETURNING group_id, position, created_at
       ), joined AS (
         INSERT INTO group_chat_members (group_id, player_id, added_by, joined_position, last_read_position, joined_at)
         SELECT c.group_id, member.id, NULLIF($1::uuid, member.id), c.position, c.position, c.created_at
           FROM created c
          CROSS JOIN unnest($2::uuid[]) AS member(id)
       )
       SELECT id FROM seeded`,
      [creator.id, [creator.id, ...otherIds], count],
    );
    for (const { id } of rows) groupIds.add(id);
  }

  function creation(creator: Player, otherIds: string[], name = 'Sortie du dimanche'): NewGroupChat {
    return { creatorId: creator.id, clientGroupId: randomUUID(), name, memberIds: otherIds, hiddenIds: [] };
  }

  async function createGroup(creator: Player, otherIds: string[], name?: string): Promise<GroupChatDetails> {
    const created = await groups.create(creation(creator, otherIds, name));
    if (typeof created === 'string') throw new Error(`Groupe non créé : ${created}`);
    groupIds.add(created.id);
    return created;
  }

  const add = (requester: Player, groupId: string, playerIds: string[], hiddenIds: string[] = []) =>
    groups.addMembers({ groupId, requesterId: requester.id, playerIds, hiddenIds });

  const leave = (player: Player, groupId: string) => groups.leave({ groupId, playerId: player.id });

  const rename = (player: Player, groupId: string, name: string) =>
    groups.rename({ groupId, playerId: player.id, name });

  /** Groupes vus par le lecteur, avec ses blocages enregistrés. */
  async function listFor(reader: Player): Promise<GroupChatSummary[]> {
    return groups.listGroups(reader.id, await moderation.hiddenPlayerIds(reader.id));
  }

  async function summaryOf(reader: Player, groupId: string): Promise<GroupChatSummary> {
    const summary = (await listFor(reader)).find(({ id }) => id === groupId);
    if (!summary) throw new Error(`Groupe ${groupId} absent de la liste`);
    return summary;
  }

  async function detailsFor(reader: Player, groupId: string): Promise<GroupChatDetails | null> {
    return groups.findDetails({ groupId, playerId: reader.id, hiddenIds: await moderation.hiddenPlayerIds(reader.id) });
  }

  async function sanction(player: Player, key: SanctionKey): Promise<void> {
    const { status, suspendedUntil } = sanctionFor(key);
    await pool.query('UPDATE players SET account_status = $2, suspended_until = $3 WHERE id = $1', [
      player.id,
      status,
      suspendedUntil,
    ]);
  }

  async function lift(player: Player): Promise<void> {
    await pool.query(`UPDATE players SET account_status = 'active', suspended_until = NULL WHERE id = $1`, [player.id]);
  }

  /** Message texte envoyé par le dépôt, avec un nouvel identifiant d'envoi. */
  async function sendText(groupId: string, sender: Player, text: string): Promise<GroupChatMessage> {
    const sent = await groups.send({ groupId, senderId: sender.id, clientMessageId: randomUUID(), text });
    if (typeof sent === 'string') throw new Error(`Message non envoyé : ${sent}`);
    return sent;
  }

  const markRead = (groupId: string, reader: Player, through: string) =>
    groups.markRead({ groupId, playerId: reader.id, through });

  /** Repère de lecture posé par le dépôt sur un message de l'historique du lecteur. */
  async function readThrough(groupId: string, reader: Player, messageId: string): Promise<void> {
    expect(await markRead(groupId, reader, messageId)).toBe('marked');
  }

  /** Page vue par le lecteur avec ses blocages enregistrés, du plus récent au plus ancien. */
  async function pageFor(reader: Player, groupId: string, before?: string, limit = 50) {
    const hiddenIds = await moderation.hiddenPlayerIds(reader.id);
    return groups.listMessages({ groupId, playerId: reader.id, hiddenIds, before, limit });
  }

  /** Historique du lecteur, du plus ancien au plus récent : type, auteur, joueur ajouté, texte. */
  async function historyFor(reader: Player, groupId: string, before?: string): Promise<(string | null)[][]> {
    const page = await pageFor(reader, groupId, before);
    if (page === null) throw new Error(`Groupe ${groupId} illisible`);
    return [...page]
      .reverse()
      .map(({ type, sender, target, text }) => [type, sender.username, target?.username ?? null, text]);
  }

  const ids = (page: GroupChatMessage[] | null) => page?.map(({ id }) => id) ?? null;

  /** Total des non-lus (`groupUnreadCount`), avec ses blocages enregistrés. */
  async function unreadFor(reader: Player): Promise<number> {
    return groups.countUnread(reader.id, await moderation.hiddenPlayerIds(reader.id));
  }

  /** Somme des non-lus de la liste des groupes : le total doit toujours lui être égal. */
  async function listedUnread(reader: Player): Promise<number> {
    return (await listFor(reader)).reduce((total, { unreadCount }) => total + unreadCount, 0);
  }

  /** Filigrane du lecteur posé sur ce message (positions comparées en SQL, jamais en JS). */
  async function readsThrough(groupId: string, reader: Player, messageId: string): Promise<boolean> {
    const { rows } = await pool.query<{ at: boolean }>(
      `SELECT m.last_read_position = msg.position AS at
         FROM group_chat_members m
         JOIN group_chat_messages msg ON msg.id = $3
        WHERE m.group_id = $1 AND m.player_id = $2`,
      [groupId, reader.id, messageId],
    );
    return rows[0]?.at ?? false;
  }

  /** Identifiants rangés par position croissante. */
  async function inPositionOrder(messageIds: string[]): Promise<string[]> {
    const { rows } = await pool.query<{ id: string }>(
      'SELECT id FROM group_chat_messages WHERE id = ANY($1::uuid[]) ORDER BY position',
      [messageIds],
    );
    return rows.map(({ id }) => id);
  }

  async function submissionsOf(sender: Player, clientMessageId: string): Promise<number> {
    const { rows } = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM group_chat_messages WHERE sender_id = $1 AND client_message_id = $2',
      [sender.id, clientMessageId],
    );
    return rows[0]?.count ?? 0;
  }

  async function events(groupId: string): Promise<EventRow[]> {
    const { rows } = await pool.query<EventRow>(
      'SELECT type, sender_id, target_id, body FROM group_chat_messages WHERE group_id = $1 ORDER BY position',
      [groupId],
    );
    return rows;
  }

  async function memberships(groupId: string): Promise<Map<string, MembershipRow>> {
    const { rows } = await pool.query<MembershipRow>(
      `SELECT m.player_id, m.added_by, arrival.type AS arrival_type, arrival.target_id AS arrival_target,
              m.last_read_position = m.joined_position AS reads_from_arrival,
              m.joined_at = arrival.created_at AS joined_at_arrival,
              m.joined_position = (SELECT max(position) FROM group_chat_messages WHERE group_id = m.group_id)
                AS joined_at_latest
         FROM group_chat_members m
         LEFT JOIN group_chat_messages arrival ON arrival.position = m.joined_position
        WHERE m.group_id = $1`,
      [groupId],
    );
    return new Map(rows.map((row) => [row.player_id, row]));
  }

  async function countOf(sql: 'groups-of-player' | 'members-of-group' | 'group' | 'creations', ...params: string[]) {
    const queries = {
      'groups-of-player': 'SELECT count(*)::int AS count FROM group_chat_members WHERE player_id = $1',
      'members-of-group': 'SELECT count(*)::int AS count FROM group_chat_members WHERE group_id = $1',
      group: 'SELECT count(*)::int AS count FROM group_chats WHERE id = $1',
      creations: 'SELECT count(*)::int AS count FROM group_chats WHERE created_by = $1 AND client_group_id = $2',
    };
    const { rows } = await pool.query<{ count: number }>(queries[sql], params);
    return rows[0]?.count ?? 0;
  }

  /** Sessions de ce lancement bloquées sur un verrou (ligne, transaction ou verrou consultatif). */
  async function lockWaiters(): Promise<number> {
    const { rows } = await pool.query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting
         FROM pg_stat_activity
        WHERE application_name = $1 AND wait_event_type = 'Lock'`,
      [applicationName],
    );
    return rows[0]?.waiting ?? 0;
  }

  /** Attend que `count` sessions de ce lancement soient bloquées sur un verrou (10 s au plus). */
  async function waitForLockWaiters(count: number): Promise<void> {
    const deadline = Date.now() + 10_000;
    while ((await lockWaiters()) < count) {
      if (Date.now() > deadline) throw new Error(`${count} attentes de verrou attendues`);
      await wait(10);
    }
  }

  /**
   * Lance `actions` pendant qu'une autre transaction tient un verrou (posé par `prepare`), et ne
   * la valide qu'une fois `waiting` sessions bloquées : les actions se disputent alors vraiment
   * ce verrou, au lieu de passer l'une après l'autre par hasard.
   */
  async function raceBehind<T>(
    prepare: (holder: pg.PoolClient) => Promise<unknown>,
    waiting: number,
    actions: (() => Promise<T>)[],
  ): Promise<T[]> {
    const holder = await pool.connect();
    let open = false;
    try {
      await holder.query('BEGIN');
      open = true;
      await prepare(holder);
      const pending = Promise.all(actions.map((action) => action()));
      // Un rejet est relevé par l'await final, pas pendant l'attente des verrous.
      pending.catch(() => undefined);

      await waitForLockWaiters(waiting);
      await holder.query('COMMIT');
      open = false;
      return await pending;
    } finally {
      if (open) await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
    }
  }

  describe('création', () => {
    it('crée le groupe, son événement created et une arrivée par membre', async () => {
      const [ana, ben, cleo] = [await newPlayer('ana'), await newPlayer('ben'), await newPlayer('cleo')];
      await befriend(ana, ben, cleo);

      const group = await createGroup(ana, [cleo.id, ben.id], 'Sortie du dimanche');
      expect(group.name).toBe('Sortie du dimanche');
      expect(group.members.map(({ player, isMe }) => [player.id, isMe])).toEqual([
        [ana.id, true],
        [ben.id, false],
        [cleo.id, false],
      ]);
      for (const member of group.members) expect(member.joinedAt).toEqual(group.createdAt);

      expect(await events(group.id)).toEqual([
        { type: 'created', sender_id: ana.id, target_id: null, body: 'Sortie du dimanche' },
      ]);
      const arrivals = await memberships(group.id);
      for (const member of [ana, ben, cleo]) {
        expect(arrivals.get(member.id)).toEqual({
          player_id: member.id,
          added_by: member === ana ? null : ana.id,
          arrival_type: 'created',
          arrival_target: null,
          reads_from_arrival: true,
          joined_at_arrival: true,
          joined_at_latest: true,
        });
      }
      expect(memberIds(await detailsFor(cleo, group.id))).toEqual([cleo.id, ana.id, ben.id]);
    });

    it('crée un groupe sans nom, sans pseudo figé, retrouvé par un réessai sans nom', async () => {
      const [ana, ben, cleo] = [await newPlayer('ana'), await newPlayer('ben'), await newPlayer('cleo')];
      await befriend(ana, ben, cleo);
      const request = { ...creation(ana, [ben.id, cleo.id]), name: null };

      const created = await groups.create(request);
      if (typeof created === 'string') throw new Error(`Groupe non créé : ${created}`);
      groupIds.add(created.id);
      expect(created.name).toBeNull();
      expect(await events(created.id)).toEqual([{ type: 'created', sender_id: ana.id, target_id: null, body: null }]);
      expect((await listFor(ben)).find((group) => group.id === created.id)).toMatchObject({
        name: null,
        lastMessage: { type: 'created', text: null },
      });

      expect(await groups.create(request)).toEqual(created);
      expect(await groups.create({ ...request, name: 'Sortie' })).toBe('creation-conflict');

      // Un renommage garde la règle du nom : jamais vide, même en SQL.
      expect(await rename(ben, created.id, 'Sortie')).toBe('renamed');
      expect((await detailsFor(cleo, created.id))?.name).toBe('Sortie');
      await expect(
        pool.query(`INSERT INTO group_chat_messages (group_id, sender_id, type) VALUES ($1, $2, 'renamed')`, [
          created.id,
          ben.id,
        ]),
      ).rejects.toThrow(/group_chat_messages_content_check/);
    });

    it('deux réessais simultanés de la même création, sur deux connexions, ne créent qu’un groupe', async () => {
      const [ana, ben, cleo, dan] = [
        await newPlayer('ana'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('dan'),
      ];
      await befriend(ana, ben, cleo, dan);
      const request = creation(ana, [ben.id, cleo.id], 'Sortie');

      // Les deux créations attendent le verrou consultatif du créateur, tenu par une autre transaction.
      const results = await raceBehind((holder) => holder.query(LOCK_PLAYER, [ana.id]), 2, [
        () => groups.create(request),
        () => groups.create({ ...request, memberIds: [cleo.id, ben.id] }),
      ]);
      const created = results.filter((result): result is GroupChatDetails => typeof result !== 'string');
      expect(created).toHaveLength(2);
      groupIds.add(created[0].id);
      expect(created[1]).toEqual(created[0]);
      expect(await countOf('creations', ana.id, request.clientGroupId)).toBe(1);
      expect(await events(created[0].id)).toHaveLength(1);

      // Même identifiant, autre contenu : conflit, sans écriture.
      expect(await groups.create({ ...request, name: 'Autre sortie' })).toBe('creation-conflict');
      expect(await groups.create({ ...request, memberIds: [ben.id, cleo.id, dan.id] })).toBe('creation-conflict');
      expect(await countOf('creations', ana.id, request.clientGroupId)).toBe(1);
    });

    it('relit la création validée par une autre transaction au lieu d’attraper le conflit d’unicité', async () => {
      const [ana, ben, cleo] = [await newPlayer('ana'), await newPlayer('ben'), await newPlayer('cleo')];
      await befriend(ana, ben, cleo);

      for (const otherName of ['Sortie', 'Autre sortie']) {
        const request = creation(ana, [ben.id, cleo.id], 'Sortie');
        let otherId = '';
        // L'autre transaction écrit le même groupe sans les verrous consultatifs : l'INSERT … ON
        // CONFLICT DO NOTHING du dépôt attend sa validation, puis relit et compare.
        const [result] = await raceBehind(
          async (holder) => {
            const { rows } = await holder.query<{ id: string }>(
              `INSERT INTO group_chats (name, created_by, client_group_id) VALUES ($1, $2, $3) RETURNING id`,
              [otherName, ana.id, request.clientGroupId],
            );
            otherId = rows[0]?.id ?? '';
            groupIds.add(otherId);
            await holder.query(
              `WITH created AS (
                 INSERT INTO group_chat_messages (group_id, sender_id, type, body)
                 VALUES ($1, $2, 'created', $3)
                 RETURNING position, created_at
               )
               INSERT INTO group_chat_members (group_id, player_id, added_by, joined_position, last_read_position, joined_at)
               SELECT $1, member.id, NULLIF($2::uuid, member.id), created.position, created.position, created.created_at
                 FROM created
                CROSS JOIN unnest($4::uuid[]) AS member(id)`,
              [otherId, ana.id, otherName, [ana.id, ben.id, cleo.id]],
            );
          },
          1,
          [() => groups.create(request)],
        );

        if (otherName === 'Sortie') expect(result).toMatchObject({ id: otherId, name: 'Sortie' });
        else expect(result).toBe('creation-conflict');
        expect(await countOf('creations', ana.id, request.clientGroupId)).toBe(1);
      }
    });

    it('refuse dans l’ordre : joueur introuvable, amitié, plafond du créateur puis des membres', async () => {
      const [ana, ben, cleo, dan, eve, outsider] = [
        await newPlayer('ana'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('dan'),
        await newPlayer('eve'),
        await newPlayer('out'),
      ];
      await befriend(ana, ben, cleo, dan, eve);
      const attempt = (otherIds: string[], hiddenIds: string[] = []) =>
        groups.create({ ...creation(ana, otherIds), hiddenIds });

      expect(await attempt([outsider.id, randomUUID()])).toBe('player-not-found');
      expect(await attempt([ben.id, cleo.id], [cleo.id])).toBe('player-not-found');
      for (const key of SANCTION_KEYS) {
        await sanction(dan, key);
        const result = await attempt([ben.id, dan.id]);
        if (HIDDEN_SANCTIONS.includes(key)) expect(result).toBe('player-not-found');
        else expect(result).toMatchObject({ name: 'Sortie du dimanche' });
        if (typeof result !== 'string') groupIds.add(result.id);
        await lift(dan);
      }
      expect(await attempt([ben.id, outsider.id])).toBe('not-mutual-friend');
      await social.unfollow(cleo.id, ana.id);
      expect(await attempt([ben.id, cleo.id])).toBe('not-mutual-friend');

      // Eve à 100 groupes, Ana aussi (un groupe créé plus haut) : le plafond du créateur d'abord.
      await seedGroups(eve, [], GROUP_CHAT_MAX_GROUPS_PER_PLAYER);
      await seedGroups(ana, [], GROUP_CHAT_MAX_GROUPS_PER_PLAYER - 1);
      expect(await countOf('groups-of-player', ana.id)).toBe(GROUP_CHAT_MAX_GROUPS_PER_PLAYER);
      expect(await attempt([ben.id, eve.id])).toBe('creator-group-limit');
      // L'amitié passe avant le plafond des membres.
      expect(await groups.create(creation(ben, [dan.id, eve.id]))).toBe('not-mutual-friend');
      await befriend(ben, dan, eve);
      expect(await groups.create(creation(ben, [dan.id, eve.id]))).toBe('member-group-limit');
    }, 30_000);
  });

  describe('ajout, renommage et départ', () => {
    it('deux ajouts simultanés à la dernière place : un seul passe', async () => {
      const ana = await newPlayer('ana');
      const friends = await friendsOf(ana, GROUP_CHAT_MAX_MEMBERS);
      const group = await createGroup(ana, friends.slice(0, GROUP_CHAT_MAX_MEMBERS - 2));
      const [late, later] = friends.slice(-2);

      // Les deux ajouts attendent la ligne du groupe, verrouillée par une autre transaction.
      const results = await raceBehind((holder) => holder.query(LOCK_GROUP_ROW, [group.id]), 2, [
        () => add(ana, group.id, [late]),
        () => add(ana, group.id, [later]),
      ]);
      expect([...results].sort()).toEqual(['added', 'group-full']);
      expect(await countOf('members-of-group', group.id)).toBe(GROUP_CHAT_MAX_MEMBERS);
      expect((await events(group.id)).filter(({ type }) => type === 'member_added')).toHaveLength(1);
    }, 30_000);

    it('vérifie l’ajout dans l’ordre du contrat et écrit un événement par nouveau membre', async () => {
      const [ana, ben, cleo, dan, eve, fay, gus, outsider] = [
        await newPlayer('ana'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('dan'),
        await newPlayer('eve'),
        await newPlayer('fay'),
        await newPlayer('gus'),
        await newPlayer('out'),
      ];
      await befriend(ana, ben, cleo, dan, eve, fay);
      const group = await createGroup(ana, [ben.id, cleo.id]);

      expect(await add(outsider, group.id, [dan.id])).toBe('group-not-found');
      expect(await add(ana, randomUUID(), [dan.id])).toBe('group-not-found');
      // Introuvable (inconnu, sanctionné, masqué), même déjà membre, avant l'amitié.
      expect(await add(ana, group.id, [gus.id, randomUUID()])).toBe('player-not-found');
      await sanction(eve, 'sans_fin');
      expect(await add(ana, group.id, [dan.id, eve.id])).toBe('player-not-found');
      await lift(eve);
      expect(await add(ana, group.id, [ben.id], [ben.id])).toBe('player-not-found');
      // Amitié réciproque avec l'auteur de l'ajout, même pour un déjà-membre.
      expect(await add(ana, group.id, [dan.id, gus.id])).toBe('not-mutual-friend');
      await social.unfollow(ben.id, ana.id);
      expect(await add(ana, group.id, [ben.id])).toBe('not-mutual-friend');
      await social.follow(ben.id, ana.id);
      // Seulement des déjà-membres : rien à écrire.
      expect(await add(ana, group.id, [ben.id, cleo.id])).toBe('added');
      expect(await events(group.id)).toHaveLength(1);

      // Dans l'ordre de la requête, déjà-membres ignorés ; l'amitié avec les autres membres
      // n'est pas exigée (Fay ne connaît ni Ben ni Cleo).
      expect(await add(ana, group.id, [fay.id, ben.id, dan.id])).toBe('added');
      expect((await events(group.id)).slice(1)).toEqual([
        { type: 'member_added', sender_id: ana.id, target_id: fay.id, body: null },
        { type: 'member_added', sender_id: ana.id, target_id: dan.id, body: null },
      ]);
      const arrivals = await memberships(group.id);
      for (const added of [fay, dan]) {
        expect(arrivals.get(added.id)).toMatchObject({
          added_by: ana.id,
          arrival_type: 'member_added',
          arrival_target: added.id,
          reads_from_arrival: true,
          joined_at_arrival: true,
        });
      }

      // Parti puis réajouté par un autre membre : il repart de son nouvel ajout.
      expect(await leave(dan, group.id)).toBe('left');
      expect(await rename(ana, group.id, 'Sans Dan')).toBe('renamed');
      await befriend(fay, dan);
      expect(await add(fay, group.id, [dan.id])).toBe('added');
      expect((await memberships(group.id)).get(dan.id)).toMatchObject({
        added_by: fay.id,
        arrival_type: 'member_added',
        arrival_target: dan.id,
        reads_from_arrival: true,
        joined_at_latest: true,
      });
      const danView = await summaryOf(dan, group.id);
      expect(danView).toMatchObject({ name: 'Sans Dan', unreadCount: 0 });
      expect(danView.lastMessage).toMatchObject({ type: 'member_added', sender: shortPlayer(fay), target: shortPlayer(dan) });
    });

    it('renomme sous le verrou du groupe, sans événement pour le nom actuel', async () => {
      const [ana, ben, cleo, outsider] = [
        await newPlayer('ana'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('out'),
      ];
      await befriend(ana, ben, cleo);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');

      expect(await rename(ben, group.id, 'Sortie longue')).toBe('renamed');
      expect(await rename(cleo, group.id, 'Sortie longue')).toBe('unchanged');
      expect(await rename(outsider, group.id, 'Pirate')).toBe('group-not-found');
      expect(await rename(ana, randomUUID(), 'Pirate')).toBe('group-not-found');
      expect(await rename(ana, 'pas-un-uuid', 'Pirate')).toBe('group-not-found');
      expect((await detailsFor(ana, group.id))?.name).toBe('Sortie longue');
      expect(await events(group.id)).toEqual([
        { type: 'created', sender_id: ana.id, target_id: null, body: 'Sortie' },
        { type: 'renamed', sender_id: ben.id, target_id: null, body: 'Sortie longue' },
      ]);
    });

    it('deux derniers membres qui partent en même temps : une seule suppression, aucune erreur', async () => {
      const [ana, ben, cleo] = [await newPlayer('ana'), await newPlayer('ben'), await newPlayer('cleo')];
      await befriend(ana, ben, cleo);
      const group = await createGroup(ana, [ben.id, cleo.id]);
      expect(await leave(cleo, group.id)).toBe('left');
      expect(await leave(cleo, group.id)).toBe('group-not-found');

      // Les deux départs attendent la ligne du groupe, verrouillée par une autre transaction.
      const results = await raceBehind((holder) => holder.query(LOCK_GROUP_ROW, [group.id]), 2, [
        () => leave(ana, group.id),
        () => leave(ben, group.id),
      ]);
      expect([...results].sort()).toEqual(['deleted', 'left']);
      expect(await countOf('group', group.id)).toBe(0);
      expect(await events(group.id)).toEqual([]);
      expect(await leave(ana, group.id)).toBe('group-not-found');
    });
  });

  it('tient le plafond de 100 groupes sous concurrence, pour un membre comme pour un créateur', async () => {
    const [seeder, ana, ben, cleo, dan, xena, kim] = [
      await newPlayer('seed'),
      await newPlayer('ana'),
      await newPlayer('ben'),
      await newPlayer('cleo'),
      await newPlayer('dan'),
      await newPlayer('xena'),
      await newPlayer('kim'),
    ];
    await befriend(ana, ben, cleo, xena);
    await befriend(dan, ben, xena);
    const group = await createGroup(ana, [ben.id, cleo.id]);

    // Xena appartient à 99 groupes : un ajout et une création simultanés la visent.
    await seedGroups(seeder, [xena.id], GROUP_CHAT_MAX_GROUPS_PER_PLAYER - 1);
    const results = await raceBehind<AdditionOrCreation>((holder) => holder.query(LOCK_PLAYER, [xena.id]), 2, [
      () => add(ana, group.id, [xena.id]),
      () => groups.create(creation(dan, [ben.id, xena.id], 'Course')),
    ]);
    for (const result of results) if (typeof result !== 'string') groupIds.add(result.id);
    expect(results.filter((result) => result === 'member-group-limit')).toHaveLength(1);
    expect(await countOf('groups-of-player', xena.id)).toBe(GROUP_CHAT_MAX_GROUPS_PER_PLAYER);

    // Kim appartient à 99 groupes : deux créations simultanées, une seule passe.
    await seedGroups(kim, [], GROUP_CHAT_MAX_GROUPS_PER_PLAYER - 1);
    await befriend(kim, ben, cleo, dan);
    const creations = await raceBehind((holder) => holder.query(LOCK_PLAYER, [kim.id]), 2, [
      () => groups.create(creation(kim, [ben.id, cleo.id], 'Premier')),
      () => groups.create(creation(kim, [cleo.id, dan.id], 'Second')),
    ]);
    for (const result of creations) if (typeof result !== 'string') groupIds.add(result.id);
    expect(creations.filter((result) => result === 'creator-group-limit')).toHaveLength(1);
    expect(await countOf('groups-of-player', kim.id)).toBe(GROUP_CHAT_MAX_GROUPS_PER_PLAYER);
  }, 30_000);

  it('supprime en cascade les appartenances, les messages et les ajouts d’un compte supprimé', async () => {
    const [ana, ben, cleo, dan] = [
      await newPlayer('ana'),
      await newPlayer('ben'),
      await newPlayer('cleo'),
      await newPlayer('dan'),
    ];
    await befriend(ana, ben, cleo, dan);
    const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');
    expect(await add(ana, group.id, [dan.id])).toBe('added');
    expect(await rename(ben, group.id, 'Sortie longue')).toBe('renamed');
    await sendText(group.id, dan, 'J’arrive !');

    // Son appartenance, son message et l'événement qui l'ajoutait disparaissent.
    await pool.query('DELETE FROM players WHERE id = $1', [dan.id]);
    expect(await events(group.id)).toEqual([
      { type: 'created', sender_id: ana.id, target_id: null, body: 'Sortie' },
      { type: 'renamed', sender_id: ben.id, target_id: null, body: 'Sortie longue' },
    ]);

    // Le groupe survit à son créateur ; les membres qu'il avait ajoutés restent, sans ajouteur.
    await pool.query('DELETE FROM players WHERE id = $1', [ana.id]);
    expect(await events(group.id)).toEqual([
      { type: 'renamed', sender_id: ben.id, target_id: null, body: 'Sortie longue' },
    ]);
    const { rows } = await pool.query<{ created_by: string | null }>(
      'SELECT created_by FROM group_chats WHERE id = $1',
      [group.id],
    );
    expect(rows).toEqual([{ created_by: null }]);
    const arrivals = await memberships(group.id);
    expect([...arrivals.keys()].sort()).toEqual([ben.id, cleo.id].sort());
    expect(arrivals.get(cleo.id)).toMatchObject({ added_by: null, arrival_type: null });

    const summary = await summaryOf(ben, group.id);
    expect(summary).toMatchObject({ name: 'Sortie longue', memberCount: 2, members: [shortPlayer(cleo)], unreadCount: 0 });
    expect(summary.lastMessage).toMatchObject({ type: 'renamed', sender: shortPlayer(ben) });
    expect(memberIds(await detailsFor(cleo, group.id))).toEqual([cleo.id, ben.id]);
  });

  describe('lectures filtrées par lecteur', () => {
    it('liste les amis réciproques visibles par pseudo, comptes privés compris', async () => {
      const [lea, ben, cleo, dan, eve, fay, gus] = [
        await newPlayer('lea'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('dan'),
        await newPlayer('eve'),
        await newPlayer('fay'),
        await newPlayer('gus'),
      ];
      await befriend(lea, ben, eve, fay, gus);
      await social.follow(lea.id, cleo.id);
      await social.follow(dan.id, lea.id);
      await players.updateAccountVisibility(gus.id, 'private');
      await sanction(eve, 'demain');
      await moderation.block(fay.id, lea.id);
      // Suivis recréés malgré le blocage : seul le filtre les écarte.
      await befriend(lea, fay);

      const mutual = async (hiddenIds: string[]) =>
        (await groups.listMutualFriends(lea.id, hiddenIds)).map(({ id }) => id);
      expect(await mutual(await moderation.hiddenPlayerIds(lea.id))).toEqual([ben.id, gus.id]);
      expect(await mutual([])).toEqual([ben.id, fay.id, gus.id]);
      await lift(eve);
      expect(await mutual([fay.id])).toEqual([ben.id, eve.id, gus.id]);
      const [first] = await groups.listMutualFriends(lea.id, []);
      expect(first).toMatchObject({ id: ben.id, username: ben.username, accountVisibility: 'public' });
    });

    it('détail : le lecteur en tête, sans les joueurs qu’il ne voit pas, null hors du groupe', async () => {
      const [ana, ben, cleo, dan, outsider] = [
        await newPlayer('ana'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('dan'),
        await newPlayer('out'),
      ];
      await befriend(ana, ben, cleo, dan);
      const group = await createGroup(ana, [dan.id, cleo.id, ben.id]);

      expect(memberIds(await detailsFor(cleo, group.id))).toEqual([cleo.id, ana.id, ben.id, dan.id]);
      await moderation.block(ben.id, cleo.id);
      expect(memberIds(await detailsFor(cleo, group.id))).toEqual([cleo.id, ana.id, dan.id]);
      expect(memberIds(await detailsFor(ben, group.id))).toEqual([ben.id, ana.id, dan.id]);
      await sanction(dan, 'banni');
      expect(memberIds(await detailsFor(ana, group.id))).toEqual([ana.id, ben.id, cleo.id]);
      // Le lecteur se voit toujours lui-même.
      expect(memberIds(await detailsFor(dan, group.id))).toEqual([dan.id, ana.id, ben.id, cleo.id]);
      await lift(dan);
      expect(memberIds(await detailsFor(ana, group.id))).toEqual([ana.id, ben.id, cleo.id, dan.id]);

      for (const groupId of [randomUUID(), group.id]) expect(await detailsFor(outsider, groupId)).toBeNull();
      expect(await groups.findDetails({ groupId: 'pas-un-uuid', playerId: ana.id, hiddenIds: [] })).toBeNull();
    });

    it('liste les groupes du lecteur : aperçu, non-lus, filtres avant le tri et historique depuis l’arrivée', async () => {
      const [lea, ben, cleo, dan, eve, fay] = [
        await newPlayer('lea'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('dan'),
        await newPlayer('eve'),
        await newPlayer('fay'),
      ];
      await befriend(lea, ben, cleo, dan, eve, fay);
      // Le cadre équipé accompagne le joueur court (aperçu, auteur du dernier message).
      await pool.query("UPDATE players SET equipped_frame = 'cadre-test' WHERE id = $1", [ben.id]);
      ben.equippedFrame = 'cadre-test';
      const first = await createGroup(lea, [ben.id, cleo.id, dan.id, eve.id], 'Premier');
      const second = await createGroup(lea, [ben.id, cleo.id], 'Second');
      const order = async (reader: Player) => (await listFor(reader)).map(({ id }) => id);
      expect(await order(lea)).toEqual([second.id, first.id]);

      // Ses propres messages ne sont pas des non-lus ; l'aperçu coupe à 160 caractères puis
      // retire les espaces de fin, comme le dépôt en mémoire.
      await sendText(first.id, ben, 'Salut');
      await sendText(first.id, lea, 'Bonjour');
      await sendText(first.id, cleo, `${'a'.repeat(159)} ${'b'.repeat(40)}`);
      expect(await summaryOf(lea, first.id)).toEqual({
        id: first.id,
        name: 'Premier',
        memberCount: 5,
        members: [ben, cleo, dan].map(shortPlayer),
        lastMessage: {
          id: expect.any(String),
          type: 'text',
          sender: shortPlayer(cleo),
          target: null,
          text: 'a'.repeat(159),
          createdAt: expect.any(Date),
          ...PLAIN,
        },
        unreadCount: 2,
      });
      expect(await order(lea)).toEqual([first.id, second.id]);

      // 160 caractères, pas 160 unités UTF-16.
      await sendText(second.id, ben, EMOJI.repeat(170));
      const secondView = await summaryOf(lea, second.id);
      expect(secondView.lastMessage?.text).toBe(EMOJI.repeat(160));
      expect(secondView.unreadCount).toBe(1);
      expect(await order(lea)).toEqual([second.id, first.id]);

      // Bloqué : ni compté, ni montré, ni dernier message, ni non-lu, ni pris pour le tri.
      await moderation.block(lea.id, dan.id);
      await sendText(first.id, dan, 'Coucou');
      const leaView = await summaryOf(lea, first.id);
      expect(leaView).toMatchObject({ memberCount: 4, members: [ben, cleo, eve].map(shortPlayer), unreadCount: 2 });
      expect(leaView.lastMessage).toMatchObject({ sender: shortPlayer(cleo) });
      expect(await order(lea)).toEqual([second.id, first.id]);
      expect(await order(ben)).toEqual([first.id, second.id]);
      expect(await summaryOf(ben, first.id)).toMatchObject({ memberCount: 5, unreadCount: 3 });

      // Sanction : même règle tant qu'elle dure, tout revient à sa levée.
      const lastWord = await sendText(first.id, eve, 'Dernier mot');
      for (const key of SANCTION_KEYS) {
        await sanction(eve, key);
        const hidden = HIDDEN_SANCTIONS.includes(key);
        const view = await summaryOf(lea, first.id);
        expect(view.memberCount).toBe(hidden ? 3 : 4);
        expect(view.members).toEqual((hidden ? [ben, cleo] : [ben, cleo, eve]).map(shortPlayer));
        expect(view.unreadCount).toBe(hidden ? 2 : 3);
        expect(view.lastMessage?.sender).toEqual(shortPlayer(hidden ? cleo : eve));
        expect(await order(lea)).toEqual(hidden ? [second.id, first.id] : [first.id, second.id]);
        await lift(eve);
      }

      // Filigrane : rien n'est plus non lu jusqu'au dernier message lu.
      await readThrough(first.id, lea, lastWord.id);
      expect((await summaryOf(lea, first.id)).unreadCount).toBe(0);

      // Un membre ajouté ne voit rien d'antérieur à son arrivée.
      expect(await add(lea, first.id, [fay.id])).toBe('added');
      const fayView = await summaryOf(fay, first.id);
      expect(fayView).toMatchObject({ memberCount: 6, unreadCount: 0 });
      expect(fayView.lastMessage).toMatchObject({ type: 'member_added', sender: shortPlayer(lea), target: shortPlayer(fay) });
      await sendText(first.id, ben, 'Bienvenue');
      expect((await summaryOf(fay, first.id)).unreadCount).toBe(1);
      expect((await summaryOf(lea, first.id)).unreadCount).toBe(1);
    }, 30_000);
  });

  describe('messages', () => {
    it('envoie un message, rend le même à un réessai identique et refuse un autre texte ou un autre groupe', async () => {
      const [ana, ben, cleo, outsider] = [
        await newPlayer('ana'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('out'),
      ];
      await befriend(ana, ben, cleo);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');
      const other = await createGroup(ana, [ben.id, cleo.id], 'Autre sortie');
      const submission = { groupId: group.id, senderId: ben.id, clientMessageId: randomUUID(), text: 'Salut' };

      const sent = await groups.send(submission);
      expect(sent).toEqual({
        id: expect.any(String),
        type: 'text',
        sender: shortPlayer(ben),
        target: null,
        text: 'Salut',
        createdAt: expect.any(Date),
        ...PLAIN,
      });
      // Même identifiant, même groupe et même texte : le même message, à la même date.
      expect(await groups.send(submission)).toEqual(sent);
      expect(await groups.send({ ...submission, text: 'Salut !' })).toBe('message-conflict');
      expect(await groups.send({ ...submission, groupId: other.id })).toBe('message-conflict');
      // L'identifiant d'envoi est propre à chaque joueur.
      expect(await groups.send({ ...submission, senderId: ana.id })).toMatchObject({
        sender: shortPlayer(ana),
        text: 'Salut',
      });
      // 2 000 caractères, pas 2 000 unités UTF-16 (contrainte de la table comprise).
      expect((await sendText(group.id, cleo, EMOJI.repeat(2000))).text).toBe(EMOJI.repeat(2000));

      const fresh = { ...submission, clientMessageId: randomUUID() };
      expect(await groups.send({ ...fresh, senderId: outsider.id })).toBe('group-not-found');
      expect(await groups.send({ ...fresh, groupId: randomUUID() })).toBe('group-not-found');
      expect(await groups.send({ ...fresh, groupId: 'pas-un-uuid' })).toBe('group-not-found');
      // Parti, son réessai est refusé sous le verrou ; son message reste aux autres.
      expect(await leave(ben, group.id)).toBe('left');
      expect(await groups.send(submission)).toBe('group-not-found');
      expect(await events(group.id)).toEqual([
        { type: 'created', sender_id: ana.id, target_id: null, body: 'Sortie' },
        { type: 'text', sender_id: ben.id, target_id: null, body: 'Salut' },
        { type: 'text', sender_id: ana.id, target_id: null, body: 'Salut' },
        { type: 'text', sender_id: cleo.id, target_id: null, body: EMOJI.repeat(2000) },
        { type: 'member_left', sender_id: ben.id, target_id: null, body: null },
      ]);
      expect(await events(other.id)).toHaveLength(1);
    });

    it('lit l’historique par pages depuis l’arrivée, repère cherché dans le groupe sans filtre', async () => {
      const [ana, ben, cleo, dan, outsider] = [
        await newPlayer('ana'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('dan'),
        await newPlayer('out'),
      ];
      await befriend(ana, ben, cleo, dan);
      await befriend(ben, dan);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');
      const other = await createGroup(ana, [ben.id, cleo.id], 'Autre sortie');
      const elsewhere = await sendText(other.id, ben, 'Ailleurs');
      const one = await sendText(group.id, ben, 'Un');
      const two = await sendText(group.id, cleo, 'Deux');
      expect(await add(ana, group.id, [dan.id])).toBe('added');
      const three = await sendText(group.id, ben, 'Trois');
      const four = await sendText(group.id, dan, 'Quatre');

      const history = await pageFor(cleo, group.id);
      expect(history?.map(({ type }) => type)).toEqual(['text', 'text', 'member_added', 'text', 'text', 'created']);
      expect(history?.slice(0, 2)).toEqual([four, three]);
      expect(history?.[2]).toEqual({
        id: expect.any(String),
        type: 'member_added',
        sender: shortPlayer(ana),
        target: shortPlayer(dan),
        text: null,
        createdAt: expect.any(Date),
        ...PLAIN,
      });
      const created = history?.at(-1);
      if (!created) throw new Error('Événement created absent');

      // `limit` au plus, du plus récent au plus ancien, puis avant le plus ancien de la page.
      expect(ids(await pageFor(cleo, group.id, undefined, 2))).toEqual([four.id, three.id]);
      expect(ids(await pageFor(cleo, group.id, three.id, 2))).toEqual([history?.[2]?.id, two.id]);
      expect(ids(await pageFor(cleo, group.id, two.id, 2))).toEqual([one.id, created.id]);
      expect(await pageFor(cleo, group.id, created.id)).toEqual([]);

      // Repère inconnu, d'un autre groupe ou mal formé : page vide pour un membre, null sinon.
      for (const before of [randomUUID(), elsewhere.id, 'pas-un-uuid']) {
        expect(await pageFor(cleo, group.id, before)).toEqual([]);
        expect(await pageFor(outsider, group.id, before)).toBeNull();
      }
      for (const groupId of [randomUUID(), 'pas-un-uuid']) expect(await pageFor(cleo, groupId)).toBeNull();
      expect(await pageFor(outsider, group.id)).toBeNull();

      // Dan ne voit rien d'antérieur à son arrivée, son propre ajout compris.
      expect(await historyFor(dan, group.id)).toEqual([
        ['member_added', ana.username, dan.username, null],
        ['text', ben.username, null, 'Trois'],
        ['text', dan.username, null, 'Quatre'],
      ]);
      expect(await historyFor(dan, group.id, three.id)).toEqual([['member_added', ana.username, dan.username, null]]);
      expect(await pageFor(dan, group.id, two.id)).toEqual([]);
      expect(await markRead(group.id, dan, two.id)).toBe('message-not-found');

      // Parti puis réajouté par Ben : il repart de son nouvel ajout.
      expect(await leave(dan, group.id)).toBe('left');
      await sendText(group.id, ana, 'Sans Dan');
      expect(await pageFor(dan, group.id)).toBeNull();
      expect(await add(ben, group.id, [dan.id])).toBe('added');
      expect(await historyFor(dan, group.id)).toEqual([['member_added', ben.username, dan.username, null]]);
      expect(await pageFor(dan, group.id, four.id)).toEqual([]);
      expect(await markRead(group.id, dan, four.id)).toBe('message-not-found');
      expect(await unreadFor(dan)).toBe(0);
    });

    it('filtre pour chaque lecteur messages et événements : blocage dans les deux sens, sanction puis levée', async () => {
      const [lea, ben, sam, zoe, max, kim] = [
        await newPlayer('lea'),
        await newPlayer('ben'),
        await newPlayer('sam'),
        await newPlayer('zoe'),
        await newPlayer('max'),
        await newPlayer('kim'),
      ];
      await befriend(lea, ben, sam, zoe);
      await befriend(ben, max);
      await befriend(sam, kim);
      const group = await createGroup(lea, [ben.id, sam.id, zoe.id], 'Sortie');
      await sendText(group.id, ben, 'De Ben');
      const fromSam = await sendText(group.id, sam, 'De Sam');
      const fromLea = await sendText(group.id, lea, 'De Lea');

      await moderation.block(lea.id, sam.id);
      // Max bloque Lea : l'ajout de Max (cible) est masqué à Lea seulement.
      await moderation.block(max.id, lea.id);
      expect(await add(ben, group.id, [max.id])).toBe('added');
      // Ajout fait par Sam : masqué à Lea (auteur).
      expect(await add(sam, group.id, [kim.id])).toBe('added');
      await sendText(group.id, sam, 'Encore Sam');

      expect(await historyFor(lea, group.id)).toEqual([
        ['created', lea.username, null, 'Sortie'],
        ['text', ben.username, null, 'De Ben'],
        ['text', lea.username, null, 'De Lea'],
      ]);
      expect(await historyFor(sam, group.id)).toEqual([
        ['text', ben.username, null, 'De Ben'],
        ['text', sam.username, null, 'De Sam'],
        ['member_added', ben.username, max.username, null],
        ['member_added', sam.username, kim.username, null],
        ['text', sam.username, null, 'Encore Sam'],
      ]);
      expect(await pageFor(zoe, group.id)).toHaveLength(7);
      // Filtres avant la limite : la page d'un message de Lea n'est pas vide.
      expect(await pageFor(lea, group.id, undefined, 1)).toEqual([fromLea]);
      expect(await unreadFor(lea)).toBe(1);
      expect(await unreadFor(sam)).toBe(1);

      // Un repère masqué depuis reste valable, pour la page suivante comme pour la lecture.
      expect(await historyFor(lea, group.id, fromSam.id)).toEqual([
        ['created', lea.username, null, 'Sortie'],
        ['text', ben.username, null, 'De Ben'],
      ]);
      await readThrough(group.id, lea, fromSam.id);
      expect(await unreadFor(lea)).toBe(0);

      // Levé, tout revient à sa place ; l'ajout de Max reste masqué tant qu'il bloque Lea.
      await moderation.unblock(lea.id, sam.id);
      expect(await historyFor(lea, group.id)).toEqual([
        ['created', lea.username, null, 'Sortie'],
        ['text', ben.username, null, 'De Ben'],
        ['text', sam.username, null, 'De Sam'],
        ['text', lea.username, null, 'De Lea'],
        ['member_added', sam.username, kim.username, null],
        ['text', sam.username, null, 'Encore Sam'],
      ]);
      expect(await unreadFor(lea)).toBe(1);
      expect(await unreadFor(sam)).toBe(2);

      // Sanction de l'auteur : ses messages et ses événements disparaissent tant qu'elle dure.
      for (const key of SANCTION_KEYS) {
        await sanction(ben, key);
        const hidden = HIDDEN_SANCTIONS.includes(key);
        const zoeHistory = await historyFor(zoe, group.id);
        expect(zoeHistory).toHaveLength(hidden ? 5 : 7);
        expect(zoeHistory.some(([, author]) => author === ben.username)).toBe(!hidden);
        expect(await unreadFor(zoe)).toBe(hidden ? 3 : 4);
        expect(await listedUnread(zoe)).toBe(hidden ? 3 : 4);
        await lift(ben);
      }
      // Sanction du joueur ajouté : l'événement qui le vise disparaît aussi.
      await sanction(max, 'banni');
      expect(await historyFor(zoe, group.id)).not.toContainEqual(['member_added', ben.username, max.username, null]);
      expect(await pageFor(zoe, group.id)).toHaveLength(6);
      await lift(max);
      expect(await pageFor(zoe, group.id)).toHaveLength(7);
    }, 30_000);

    it('repère de lecture : au plus haut, jamais en arrière, seulement dans l’historique du lecteur', async () => {
      const [ana, ben, cleo, outsider] = [
        await newPlayer('ana'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('out'),
      ];
      await befriend(ana, ben, cleo);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');
      const other = await createGroup(ana, [ben.id, cleo.id], 'Autre sortie');
      const elsewhere = await sendText(other.id, ben, 'Ailleurs');
      const one = await sendText(group.id, ben, 'Un');
      const two = await sendText(group.id, ben, 'Deux');
      expect(await rename(ben, group.id, 'Sortie longue')).toBe('renamed');
      const [renamed] = (await pageFor(cleo, group.id, undefined, 1)) ?? [];
      if (renamed?.type !== 'renamed') throw new Error('Renommage absent');
      const three = await sendText(group.id, ben, 'Trois');
      expect(await unreadFor(cleo)).toBe(4);

      await readThrough(group.id, cleo, two.id);
      expect(await readsThrough(group.id, cleo, two.id)).toBe(true);
      // Un repère plus ancien ne fait rien reculer ; le même ne change rien.
      await readThrough(group.id, cleo, one.id);
      expect(await readsThrough(group.id, cleo, two.id)).toBe(true);
      await readThrough(group.id, cleo, two.id);
      expect(await readsThrough(group.id, cleo, two.id)).toBe(true);
      // Un événement est un repère valable.
      await readThrough(group.id, cleo, renamed.id);
      expect(await readsThrough(group.id, cleo, renamed.id)).toBe(true);
      expect(await unreadFor(cleo)).toBe(2);
      expect(await listedUnread(cleo)).toBe(2);

      // Repère d'un autre groupe, inconnu ou mal formé ; discussion inconnue ou d'un autre.
      for (const through of [elsewhere.id, randomUUID(), 'pas-un-uuid']) {
        expect(await markRead(group.id, cleo, through)).toBe('message-not-found');
        expect(await markRead(group.id, outsider, through)).toBe('group-not-found');
      }
      for (const groupId of [randomUUID(), 'pas-un-uuid']) {
        expect(await markRead(groupId, cleo, three.id)).toBe('group-not-found');
      }
      expect(await markRead(group.id, outsider, three.id)).toBe('group-not-found');
      expect(await readsThrough(group.id, cleo, renamed.id)).toBe(true);

      // Envoyer ne déplace pas son propre repère.
      await sendText(group.id, cleo, 'De Cleo');
      expect(await readsThrough(group.id, cleo, renamed.id)).toBe(true);
      expect(await unreadFor(cleo)).toBe(2);
      await readThrough(group.id, cleo, three.id);
      expect(await unreadFor(cleo)).toBe(1);
    });

    it('compte tous ses non-lus en une requête, comme la somme de sa liste, blocages et sanctions compris', async () => {
      const [lea, ben, cleo, dan, eve] = [
        await newPlayer('lea'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('dan'),
        await newPlayer('eve'),
      ];
      await befriend(lea, ben, cleo, dan, eve);
      await befriend(ben, dan);
      const first = await createGroup(lea, [ben.id, cleo.id], 'Premier');
      const second = await createGroup(ben, [lea.id, dan.id], 'Second');
      const left = await createGroup(lea, [ben.id, eve.id], 'Quitté');
      expect(await unreadFor(lea)).toBe(0);

      // Ni ses propres messages ni les événements ne comptent.
      await sendText(first.id, ben, 'Un');
      await sendText(first.id, cleo, 'Deux');
      await sendText(first.id, lea, 'Trois');
      expect(await rename(cleo, first.id, 'Premier groupe')).toBe('renamed');
      await sendText(second.id, dan, 'Quatre');
      await sendText(second.id, ben, 'Cinq');
      await sendText(left.id, eve, 'Six');
      expect(await unreadFor(lea)).toBe(5);
      expect(await listedUnread(lea)).toBe(5);
      // Un groupe quitté ne compte plus.
      expect(await leave(lea, left.id)).toBe('left');
      expect(await unreadFor(lea)).toBe(4);
      expect(await listedUnread(lea)).toBe(4);

      // Blocage dans un sens puis dans l'autre.
      await moderation.block(lea.id, dan.id);
      expect(await unreadFor(lea)).toBe(3);
      await moderation.block(cleo.id, lea.id);
      expect(await unreadFor(lea)).toBe(2);
      expect(await listedUnread(lea)).toBe(2);
      expect(await groups.countUnread(lea.id, [ben.id])).toBe(2);
      await moderation.unblock(lea.id, dan.id);
      await moderation.unblock(cleo.id, lea.id);
      expect(await unreadFor(lea)).toBe(4);

      for (const key of SANCTION_KEYS) {
        await sanction(ben, key);
        const hidden = HIDDEN_SANCTIONS.includes(key);
        expect(await unreadFor(lea)).toBe(hidden ? 2 : 4);
        expect(await listedUnread(lea)).toBe(hidden ? 2 : 4);
        await lift(ben);
      }

      expect(await unreadFor(lea)).toBe(4);
      expect(await groups.countUnread(randomUUID(), [])).toBe(0);
      expect(await groups.countUnread('pas-un-uuid', [])).toBe(0);
    }, 30_000);
  });

  describe('messages sous concurrence', () => {
    it('deux envois simultanés : le second attend le verrou du groupe, aucun non-lu ne reste derrière le filigrane', async () => {
      const [ana, ben, cleo] = [await newPlayer('ana'), await newPlayer('ben'), await newPlayer('cleo')];
      await befriend(ana, ben, cleo);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');

      // Le premier envoi obtient sa position puis attend la ligne de son auteur ; le second arrive
      // sur une autre connexion. Sans verrou du groupe avant la séquence, le second serait validé
      // avant le premier : un lecteur qui le marquerait lu laisserait le premier derrière son filigrane.
      const holder = await pool.connect();
      let open = false;
      try {
        await holder.query('BEGIN');
        open = true;
        await holder.query(LOCK_PLAYER_ROW, [ana.id]);
        const first = sendText(group.id, ana, 'Premier');
        first.catch(() => undefined);
        await waitForLockWaiters(1);
        const second = sendText(group.id, ben, 'Second');
        second.catch(() => undefined);
        await waitForLockWaiters(2);

        // Rien n'est visible tant que le premier n'est pas validé.
        expect(await historyFor(cleo, group.id)).toEqual([['created', ana.username, null, 'Sortie']]);
        expect(await unreadFor(cleo)).toBe(0);
        await holder.query('COMMIT');
        open = false;

        const [sentFirst, sentSecond] = [await first, await second];
        expect(await inPositionOrder([sentSecond.id, sentFirst.id])).toEqual([sentFirst.id, sentSecond.id]);
        expect(await unreadFor(cleo)).toBe(2);
        await readThrough(group.id, cleo, sentSecond.id);
        expect(await unreadFor(cleo)).toBe(0);
        expect(await historyFor(cleo, group.id)).toEqual([
          ['created', ana.username, null, 'Sortie'],
          ['text', ana.username, null, 'Premier'],
          ['text', ben.username, null, 'Second'],
        ]);
      } finally {
        if (open) await holder.query('ROLLBACK').catch(() => undefined);
        holder.release();
      }
    }, 30_000);

    it('réessais simultanés du même identifiant d’envoi : un seul message, rendu à chacun', async () => {
      const [ana, ben, cleo] = [await newPlayer('ana'), await newPlayer('ben'), await newPlayer('cleo')];
      await befriend(ana, ben, cleo);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');
      const other = await createGroup(ana, [ben.id, cleo.id], 'Autre sortie');
      const retry = { groupId: group.id, senderId: ben.id, clientMessageId: randomUUID(), text: 'Salut' };

      // Même groupe : les trois envois attendent la ligne du groupe, verrouillée par une autre transaction.
      const retries = await raceBehind((holder) => holder.query(LOCK_GROUP_ROW, [group.id]), 3, [
        () => groups.send(retry),
        () => groups.send(retry),
        () => groups.send(retry),
      ]);
      const [sent] = retries;
      expect(sent).toMatchObject({ type: 'text', sender: shortPlayer(ben), text: 'Salut' });
      expect(retries).toEqual([sent, sent, sent]);
      expect(await submissionsOf(ben, retry.clientMessageId)).toBe(1);

      // Même identifiant, autre texte : un message et un conflit.
      const clash = { ...retry, clientMessageId: randomUUID() };
      const clashes = await raceBehind((holder) => holder.query(LOCK_GROUP_ROW, [group.id]), 2, [
        () => groups.send(clash),
        () => groups.send({ ...clash, text: 'Bonjour' }),
      ]);
      expect(clashes.filter((result) => result === 'message-conflict')).toHaveLength(1);
      expect(await submissionsOf(ben, clash.clientMessageId)).toBe(1);

      // Deux groupes, deux verrous distincts : l'un attend la ligne de son auteur (clé étrangère),
      // l'autre la ligne du premier dans l'index unique, puis conflit au lieu d'une erreur 23505.
      const crossed = { ...retry, clientMessageId: randomUUID() };
      const crossings = await raceBehind((holder) => holder.query(LOCK_PLAYER_ROW, [ben.id]), 2, [
        () => groups.send(crossed),
        () => groups.send({ ...crossed, groupId: other.id }),
      ]);
      expect(crossings.filter((result) => result === 'message-conflict')).toHaveLength(1);
      expect(await submissionsOf(ben, crossed.clientMessageId)).toBe(1);
      expect((await events(group.id)).length + (await events(other.id)).length).toBe(5);
    }, 30_000);

    it('repères de lecture simultanés : le plus récent l’emporte, quel que soit l’ordre', async () => {
      const [ana, ben, cleo] = [await newPlayer('ana'), await newPlayer('ben'), await newPlayer('cleo')];
      await befriend(ana, ben, cleo);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');
      const one = await sendText(group.id, ben, 'Un');
      const two = await sendText(group.id, ben, 'Deux');
      const three = await sendText(group.id, ben, 'Trois');
      const four = await sendText(group.id, ben, 'Quatre');

      // Les quatre repères attendent la ligne de Cleo, verrouillée par une autre transaction.
      const results = await raceBehind(
        (holder) => holder.query(LOCK_MEMBERSHIP_ROW, [group.id, cleo.id]),
        4,
        [two, four, one, three].map(({ id }) => () => markRead(group.id, cleo, id)),
      );
      expect(results).toEqual(['marked', 'marked', 'marked', 'marked']);
      expect(await readsThrough(group.id, cleo, four.id)).toBe(true);
      expect(await unreadFor(cleo)).toBe(0);

      // Des repères plus anciens, simultanés avec un nouveau message, ne font rien reculer.
      const [, ...older] = await Promise.all([
        sendText(group.id, ben, 'Cinq'),
        ...[one, three, four].map(({ id }) => markRead(group.id, cleo, id)),
      ]);
      expect(older).toEqual(['marked', 'marked', 'marked']);
      expect(await readsThrough(group.id, cleo, four.id)).toBe(true);
      expect(await unreadFor(cleo)).toBe(1);
    }, 30_000);
  });

  describe('réponses, modifications et suppressions', () => {
    /** Réponse envoyée par le dépôt, avec les blocages enregistrés de son auteur. */
    async function replyWith(groupId: string, sender: Player, text: string, replyToId: string) {
      const hiddenIds = await moderation.hiddenPlayerIds(sender.id);
      return groups.send({ groupId, senderId: sender.id, clientMessageId: randomUUID(), text, replyToId, hiddenIds });
    }

    async function edit(groupId: string, player: Player, messageId: string, text: string, at = new Date()) {
      const hiddenIds = await moderation.hiddenPlayerIds(player.id);
      return groups.editMessage({ groupId, playerId: player.id, messageId, text, now: at, hiddenIds });
    }

    const remove = (groupId: string, player: Player, messageId: string) =>
      groups.deleteMessage({ groupId, playerId: player.id, messageId, now: new Date() });

    async function seenBy(reader: Player, groupId: string, messageId: string) {
      return (await pageFor(reader, groupId))?.find(({ id }) => id === messageId);
    }

    async function storedRow(messageId: string) {
      const { rows } = await pool.query<{
        body: string | null;
        reply_to_id: string | null;
        edited: boolean;
        deleted: boolean;
      }>(
        `SELECT body, reply_to_id, edited_at IS NOT NULL AS edited, deleted_at IS NOT NULL AS deleted
           FROM group_chat_messages WHERE id = $1`,
        [messageId],
      );
      return rows[0];
    }

    it('répond à un message visible de l’auteur et refuse toute autre cible, filtres écrits en SQL', async () => {
      const [ana, ben, cleo, dan] = [
        await newPlayer('ana'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('dan'),
      ];
      await befriend(ana, ben, cleo, dan);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');
      const other = await createGroup(ana, [ben.id, cleo.id], 'Autre');
      const question = await sendText(group.id, cleo, `${EMOJI.repeat(170)}`);
      const elsewhere = await sendText(other.id, cleo, 'Ailleurs');
      const beforeDan = await sendText(group.id, ben, 'Avant Dan');
      expect(await add(ana, group.id, [dan.id])).toBe('added');
      const afterDan = await sendText(group.id, cleo, 'Après Dan');
      const removed = await sendText(group.id, ben, 'Supprimé');
      expect(await remove(group.id, ben, removed.id)).toBe('deleted');
      const created = (await pageFor(ana, group.id))?.at(-1);
      if (!created) throw new Error('Événement created absent');

      const answer = await replyWith(group.id, ana, 'Réponse', question.id);
      expect(answer).toEqual({
        id: expect.any(String),
        type: 'text',
        sender: shortPlayer(ana),
        target: null,
        text: 'Réponse',
        createdAt: expect.any(Date),
        editedAt: null,
        deleted: false,
        replyTo: { id: question.id, sender: shortPlayer(cleo), text: EMOJI.repeat(160), state: 'visible' },
      });

      for (const replyToId of [randomUUID(), 'pas-un-uuid', elsewhere.id, removed.id, created.id]) {
        expect(await replyWith(group.id, ana, 'Non', replyToId)).toBe('reply-unavailable');
      }
      // Antérieur à l'arrivée de Dan.
      expect(await replyWith(group.id, dan, 'Non', beforeDan.id)).toBe('reply-unavailable');
      // Auteur bloqué dans un sens puis dans l'autre, puis sanctionné.
      await moderation.block(cleo.id, dan.id);
      expect(await replyWith(group.id, dan, 'Non', afterDan.id)).toBe('reply-unavailable');
      await moderation.unblock(cleo.id, dan.id);
      await moderation.block(dan.id, cleo.id);
      expect(await replyWith(group.id, dan, 'Non', afterDan.id)).toBe('reply-unavailable');
      await moderation.unblock(dan.id, cleo.id);
      await sanction(cleo, 'banni');
      expect(await replyWith(group.id, dan, 'Non', afterDan.id)).toBe('reply-unavailable');
      await lift(cleo);
      expect(await replyWith(group.id, dan, 'Oui', afterDan.id)).toMatchObject({ replyTo: { state: 'visible' } });
      // Hors du groupe : le groupe d'abord.
      const outsider = await newPlayer('eve');
      expect(await replyWith(group.id, outsider, 'Non', question.id)).toBe('group-not-found');
    }, 30_000);

    it('montre le message cité selon le lecteur : visible, supprimé ou indisponible, aperçu de la liste compris', async () => {
      const [ana, ben, cleo, dan] = [
        await newPlayer('ana'),
        await newPlayer('ben'),
        await newPlayer('cleo'),
        await newPlayer('dan'),
      ];
      await befriend(ana, ben, cleo, dan);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');
      const question = await sendText(group.id, cleo, 'Qui vient ?');
      expect(await add(ana, group.id, [dan.id])).toBe('added');
      const answer = await replyWith(group.id, ana, 'Moi', question.id);
      if (typeof answer === 'string') throw new Error(answer);
      const unavailable = { id: question.id, sender: null, text: null, state: 'unavailable' };

      expect((await seenBy(dan, group.id, answer.id))?.replyTo).toEqual(unavailable);
      expect((await summaryOf(dan, group.id)).lastMessage?.replyTo).toEqual(unavailable);
      await moderation.block(ben.id, cleo.id);
      expect((await seenBy(ben, group.id, answer.id))?.replyTo).toEqual(unavailable);
      await sanction(cleo, 'banni');
      expect((await seenBy(ana, group.id, answer.id))?.replyTo).toEqual(unavailable);
      await lift(cleo);
      expect((await summaryOf(ana, group.id)).lastMessage?.replyTo).toEqual({
        id: question.id,
        sender: shortPlayer(cleo),
        text: 'Qui vient ?',
        state: 'visible',
      });

      expect(await remove(group.id, cleo, question.id)).toBe('deleted');
      const deleted = { id: question.id, sender: shortPlayer(cleo), text: null, state: 'deleted' };
      expect((await seenBy(ana, group.id, answer.id))?.replyTo).toEqual(deleted);
      expect((await summaryOf(ana, group.id)).lastMessage?.replyTo).toEqual(deleted);
      expect((await seenBy(dan, group.id, answer.id))?.replyTo).toEqual(unavailable);
      expect((await seenBy(ben, group.id, answer.id))?.replyTo).toEqual(unavailable);
    }, 30_000);

    it('modifie sous le verrou du groupe avec l’heure de Node, pendant 15 minutes, ses seuls messages texte', async () => {
      const [ana, ben, cleo] = [await newPlayer('ana'), await newPlayer('ben'), await newPlayer('cleo')];
      await befriend(ana, ben, cleo);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');
      const mine = await sendText(group.id, ben, 'Rendez-vous à 9 h');
      const theirs = await sendText(group.id, cleo, 'D’accord');
      const created = (await pageFor(ana, group.id))?.at(-1);
      if (!created) throw new Error('Événement created absent');
      const at = new Date(mine.createdAt.getTime() + 14 * MINUTE);

      // Une autre transaction tient le groupe : la modification attend son verrou.
      const holder = await pool.connect();
      let edited: Awaited<ReturnType<typeof edit>>;
      try {
        await holder.query('BEGIN');
        await holder.query(LOCK_GROUP_ROW, [group.id]);
        const pending = edit(group.id, ben, mine.id, 'Rendez-vous à 10 h', at);
        await wait(150);
        expect((await storedRow(mine.id))?.body).toBe('Rendez-vous à 9 h');
        await holder.query('COMMIT');
        edited = await pending;
      } finally {
        holder.release();
      }
      expect(edited).toEqual({ ...mine, text: 'Rendez-vous à 10 h', editedAt: at });
      expect(await seenBy(cleo, group.id, mine.id)).toEqual(edited);
      expect(ids(await pageFor(cleo, group.id))?.slice(0, 2)).toEqual([theirs.id, mine.id]);

      // Même texte : inchangé, même après le délai.
      const later = new Date(mine.createdAt.getTime() + 60 * MINUTE);
      expect(await edit(group.id, ben, mine.id, 'Rendez-vous à 10 h', later)).toEqual(edited);
      expect(await edit(group.id, ben, mine.id, 'Rendez-vous à 11 h', later)).toBe('edit-window-closed');
      const limit = new Date(mine.createdAt.getTime() + 15 * MINUTE);
      expect(await edit(group.id, ben, mine.id, 'Rendez-vous à 11 h', limit)).toBe('edit-window-closed');

      for (const messageId of [theirs.id, created.id, randomUUID(), 'pas-un-uuid']) {
        expect(await edit(group.id, ben, messageId, 'Piraté')).toBe('own-message-not-found');
        expect(await remove(group.id, ben, messageId)).toBe('own-message-not-found');
      }
      const outsider = await newPlayer('dan');
      expect(await edit(group.id, outsider, mine.id, 'Piraté')).toBe('group-not-found');
      expect(await remove(group.id, outsider, mine.id)).toBe('group-not-found');
      expect(await edit(randomUUID(), ben, mine.id, 'Piraté')).toBe('group-not-found');

      // Parti puis réajouté : ses messages d'avant ne sont plus dans son historique.
      expect(await leave(ben, group.id)).toBe('left');
      expect(await add(ana, group.id, [ben.id])).toBe('added');
      expect(await edit(group.id, ben, mine.id, 'Retour', at)).toBe('own-message-not-found');
      expect(await remove(group.id, ben, mine.id)).toBe('own-message-not-found');
    }, 30_000);

    it('supprime pour tout le monde, sans trace et de façon idempotente : texte et cible effacés, non-lus recalculés', async () => {
      const [ana, ben, cleo] = [await newPlayer('ana'), await newPlayer('ben'), await newPlayer('cleo')];
      await befriend(ana, ben, cleo);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');
      const question = await sendText(group.id, ana, 'Qui vient ?');
      const submission = {
        groupId: group.id,
        senderId: ben.id,
        clientMessageId: randomUUID(),
        text: 'Moi',
        replyToId: question.id,
        hiddenIds: [],
      };
      const answer = await groups.send(submission);
      if (typeof answer === 'string') throw new Error(answer);
      // Dédoublonnage : la cible fait partie de la comparaison.
      expect(await groups.send(submission)).toEqual(answer);
      expect(await groups.send({ ...submission, replyToId: undefined })).toBe('message-conflict');
      const elsewhere = await sendText(group.id, cleo, 'Autre cible');
      expect(await groups.send({ ...submission, replyToId: elsewhere.id })).toBe('message-conflict');
      expect(await edit(group.id, ben, answer.id, 'Moi, à 9 h')).toMatchObject({ editedAt: expect.any(Date) });
      expect(await unreadFor(ana)).toBe(2);
      expect(await listedUnread(ana)).toBe(2);

      expect(await remove(group.id, ben, answer.id)).toBe('deleted');
      expect(await remove(group.id, ben, answer.id)).toBe('deleted');
      expect(await storedRow(answer.id)).toEqual({ body: null, reply_to_id: null, edited: true, deleted: true });
      // Comme sur Instagram, le message disparaît de l'historique de tous les membres.
      for (const reader of [ana, ben, cleo]) expect(await seenBy(reader, group.id, answer.id)).toBeUndefined();
      expect(await unreadFor(ana)).toBe(1);
      expect(await listedUnread(ana)).toBe(1);
      expect(await edit(group.id, ben, answer.id, 'Finalement non')).toBe('message-deleted');
      expect(await groups.send(submission)).toBe('message-conflict');

      // Le dernier message supprimé, l'aperçu de la liste reprend le précédent visible.
      expect(await remove(group.id, cleo, elsewhere.id)).toBe('deleted');
      expect((await summaryOf(ana, group.id)).lastMessage).toMatchObject({
        id: question.id,
        text: 'Qui vient ?',
        deleted: false,
      });
      // « Messages précédents » depuis un repère supprimé depuis son chargement.
      expect((await pageFor(ana, group.id, elsewhere.id))?.map(({ id }) => id)).toEqual([
        question.id,
        (await pageFor(ana, group.id))?.at(-1)?.id,
      ]);
      // Supprimer le message cité garde la réponse ; les contraintes refusent un état incohérent.
      await expect(
        pool.query(`UPDATE group_chat_messages SET deleted_at = now() WHERE id = $1`, [question.id]),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        pool.query(`UPDATE group_chat_messages SET reply_to_id = id WHERE id = $1`, [question.id]),
      ).rejects.toMatchObject({ code: '23514' });
      const created = (await pageFor(ana, group.id))?.at(-1);
      await expect(
        pool.query(`UPDATE group_chat_messages SET edited_at = now() WHERE id = $1`, [created?.id]),
      ).rejects.toMatchObject({ code: '23514' });
    }, 30_000);

    it('une réponse garde sa ligne, sans cible, quand le message cité disparaît avec le compte de son auteur', async () => {
      const [ana, ben, cleo] = [await newPlayer('ana'), await newPlayer('ben'), await newPlayer('cleo')];
      await befriend(ana, ben, cleo);
      const group = await createGroup(ana, [ben.id, cleo.id], 'Sortie');
      const question = await sendText(group.id, cleo, 'Qui vient ?');
      const answer = await replyWith(group.id, ben, 'Moi', question.id);
      if (typeof answer === 'string') throw new Error(answer);

      await pool.query('DELETE FROM players WHERE id = $1', [cleo.id]);
      expect(await storedRow(answer.id)).toMatchObject({ body: 'Moi', reply_to_id: null });
      expect(await seenBy(ana, group.id, answer.id)).toEqual({ ...answer, replyTo: null });
    }, 30_000);
  });
  describe('destinataires des signaux en temps réel', () => {
    const sorted = (list: string[] | null) => (list === null ? null : [...list].sort());

    it('ne garde que les membres actuels qui voient l’auteur, et le « Vu » des deux pour « en train d’écrire »', async () => {
      const lea = await newPlayer('a');
      const hugo = await newPlayer('b');
      const blocker = await newPlayer('c');
      const blocked = await newPlayer('d');
      const banned = await newPlayer('e');
      const expired = await newPlayer('f');
      const outsider = await newPlayer('g');
      await befriend(lea, hugo, blocker, blocked, banned, expired);
      const group = await createGroup(lea, [hugo, blocker, blocked, banned, expired].map(({ id }) => id));

      // Blocages dans les deux sens, une sanction active et une suspension échue (visible).
      await moderation.block(blocker.id, lea.id);
      await moderation.block(lea.id, blocked.id);
      await sanction(banned, 'banni');
      await sanction(expired, 'echue');

      expect(sorted(await groups.signalRecipients(group.id, lea.id))).toEqual(sorted([lea.id, hugo.id, expired.id]));
      expect(sorted(await groups.signalRecipients(group.id, hugo.id))).toEqual(
        sorted([lea.id, hugo.id, blocker.id, blocked.id, expired.id]),
      );
      // Auteur restreint : personne.
      expect(await groups.signalRecipients(group.id, banned.id)).toEqual([]);
      // Non-membre : il ne figure pas dans la liste, qui reste celle des membres qui le voient.
      expect(await groups.signalRecipients(group.id, outsider.id)).not.toContain(outsider.id);
      expect(await groups.signalRecipients(randomUUID(), lea.id)).toEqual([]);

      // « En train d'écrire » : sans l'auteur, membres dont le « Vu » est actif, auteur compris.
      expect(sorted(await groups.typingRecipients(group.id, lea.id))).toEqual(sorted([hugo.id, expired.id]));
      await players.updateReadReceipts(expired.id, false);
      expect(await groups.typingRecipients(group.id, lea.id)).toEqual([hugo.id]);
      // Le membre qui a coupé son « Vu » reste membre : liste vide, pas `null`.
      expect(await groups.typingRecipients(group.id, expired.id)).toEqual([]);
      await players.updateReadReceipts(lea.id, false);
      expect(await groups.typingRecipients(group.id, lea.id)).toEqual([]);
      expect(await groups.typingRecipients(group.id, outsider.id)).toBeNull();
      expect(await groups.typingRecipients(randomUUID(), lea.id)).toBeNull();
      expect(await groups.typingRecipients('pas-un-uuid', lea.id)).toBeNull();

      // Départ : le partant n'est plus destinataire ni membre pour « en train d'écrire ».
      expect(await leave(hugo, group.id)).toBe('left');
      expect(sorted(await groups.signalRecipients(group.id, hugo.id))).toEqual(
        sorted([lea.id, blocker.id, blocked.id, expired.id]),
      );
      expect(await groups.typingRecipients(group.id, hugo.id)).toBeNull();
    }, 30_000);
  });
});
