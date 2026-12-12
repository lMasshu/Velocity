import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GROUP_CHAT_MAX_GROUPS_PER_PLAYER } from '../../core/services/groupChatRules.js';
import { HIDDEN_SANCTIONS, SANCTION_KEYS, sanctionFor } from '../../test/accountSanctions.js';
import { buildTestApp, type TestSession } from '../../test/testApp.js';
import { InMemoryActivityRepository } from '../repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryGroupChatRepository } from '../repositories/inMemory/inMemoryGroupChatRepo.js';
import { InMemoryModerationRepository } from '../repositories/inMemory/inMemoryModerationRepo.js';
import { InMemoryPlayerRepository } from '../repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemorySocialRepository } from '../repositories/inMemory/inMemorySocialRepo.js';
import {
  GROUP_CHAT_REFUSAL_REPLIES,
  INVALID_GROUP_ID as INVALID_GROUP_ID_MESSAGE,
  INVALID_MESSAGE_ID,
} from './groupChatRoutes.js';

// Caractères construits par leur code : aucune séquence d'échappement dans ce fichier.
const EMOJI = String.fromCodePoint(0x1f3c3);
const NEWLINE = String.fromCharCode(10);
const TAB = String.fromCharCode(9);
const CARRIAGE_RETURN = String.fromCharCode(13);
const NUL = String.fromCharCode(0);
const LONE_SURROGATE = String.fromCharCode(0xd800);
const BACKSLASH = String.fromCharCode(92);
const E_ACUTE = String.fromCharCode(0xe9);

/** Liste blanche des champs d'un joueur complet (ordre alphabétique). */
const PLAYER_KEYS = [
  'accountVisibility',
  'avatarUrl',
  'createdAt',
  'equippedFrame',
  'experience',
  'id',
  'level',
  'practicedSport',
  'username',
];

const UNAUTHENTICATED = { error: 'Authentification requise' };
const INVALID_GROUP_ID = { error: 'Identifiant de discussion invalide.' };
const INVALID_CREATION = { error: 'Choisis un nom de 1 à 60 caractères et de 2 à 24 amis.' };
const INVALID_NAME = { error: 'Le nom du groupe doit contenir de 1 à 60 caractères.' };
const INVALID_ADDITION = { error: 'Choisis de 1 à 24 amis à ajouter.' };
const NOT_MUTUAL = { error: 'Il faut vous suivre mutuellement pour ajouter ce joueur.' };
const GROUP_NOT_FOUND = { error: 'Discussion introuvable.' };
const PLAYER_NOT_FOUND = { error: 'Joueur introuvable.' };
const CREATION_CONFLICT = { error: 'Cette création est déjà associée à un autre groupe.' };
const CREATOR_LIMIT = { error: 'Tu fais déjà partie de 100 groupes.' };
const MEMBER_LIMIT = { error: 'Un des joueurs choisis fait déjà partie de 100 groupes.' };
const GROUP_FULL = { error: 'Ce groupe est complet.' };
const INVALID_PAGE = { error: 'Paramètres de discussion invalides.' };
const INVALID_MESSAGE = { error: 'Le message doit contenir entre 1 et 2 000 caractères.' };
const INVALID_READ_MARK = { error: 'Repère de lecture invalide.' };
const MESSAGE_CONFLICT = { error: 'Cet envoi est déjà associé à un autre message.' };
const MESSAGE_NOT_FOUND = { error: 'Message introuvable dans la discussion.' };

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface Member extends TestSession {
  username: string;
  createdAt: string;
}

interface ShortPlayerBody {
  id: string;
  username: string;
  avatarUrl: string | null;
  equippedFrame: string | null;
}

interface ReplyBody {
  id: string;
  sender: ShortPlayerBody | null;
  text: string | null;
  state: 'visible' | 'deleted' | 'unavailable';
}

interface MessageBody {
  id: string;
  type: string;
  sender: ShortPlayerBody;
  target: ShortPlayerBody | null;
  text: string | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  replyTo: ReplyBody | null;
}

/** Champs d'un message ni modifié, ni supprimé, ni réponse (tout événement), dans l'ordre du contrat. */
const PLAIN = { editedAt: null, deleted: false, replyTo: null };

interface SummaryBody {
  id: string;
  name: string;
  memberCount: number;
  members: ShortPlayerBody[];
  lastMessage: MessageBody | null;
  unreadCount: number;
}

interface DetailsBody {
  id: string;
  name: string;
  createdAt: string;
  members: { player: { id: string; username: string }; joinedAt: string; isMe: boolean }[];
}

interface PageBody {
  messages: MessageBody[];
  nextCursor: string | null;
}

interface UnreadCountBody {
  unreadCount: number;
  groupUnreadCount: number;
}

/**
 * Statut, `Cache-Control: no-store` et, si donné, le corps exact (ordre des clés compris).
 * Un 204 n'a jamais de corps.
 */
function expectReply(response: LightMyRequestResponse, status: number, body?: object): void {
  expect(response.statusCode, response.body).toBe(status);
  expect(response.headers['cache-control']).toBe('no-store');
  if (status === 204) expect(response.body).toBe('');
  if (body !== undefined) expect(response.body).toBe(JSON.stringify(body));
}

/** Joueur complet tel que le renvoie l'API, dans l'ordre des clés du contrat. */
function playerBody(member: Member) {
  return {
    id: member.playerId,
    username: member.username,
    level: 1,
    experience: 0,
    createdAt: member.createdAt,
    avatarUrl: null,
    practicedSport: null,
    accountVisibility: 'public',
    equippedFrame: null,
  };
}

function shortPlayer(member: Member): ShortPlayerBody {
  return { id: member.playerId, username: member.username, avatarUrl: null, equippedFrame: null };
}

const usernames = (members: { username: string }[]) => members.map(({ username }) => username);
const memberNames = (details: DetailsBody) => details.members.map(({ player }) => player.username);
/** Historique résumé : type, auteur, joueur ajouté et texte de chaque message. */
const lines = (messages: MessageBody[]) =>
  messages.map(({ type, sender, target, text }) => [type, sender.username, target?.username ?? null, text]);

describe('discussions de groupe : amis réciproques, groupes et membres (HTTP, dépôts en mémoire)', () => {
  let app: FastifyInstance;
  let players: InMemoryPlayerRepository;
  let social: InMemorySocialRepository;
  let moderation: InMemoryModerationRepository;
  let groupChats: InMemoryGroupChatRepository;
  let counter = 0;
  /** Avance de l'horloge des modifications sur l'heure réelle, en millisecondes. */
  let clockOffset = 0;

  beforeEach(async () => {
    clockOffset = 0;
    players = new InMemoryPlayerRepository();
    const activities = new InMemoryActivityRepository();
    social = new InMemorySocialRepository(players, activities);
    moderation = new InMemoryModerationRepository(players, social);
    groupChats = new InMemoryGroupChatRepository(players, social, moderation);
    app = await buildTestApp({
      playerRepo: players,
      activityRepo: activities,
      socialRepo: social,
      moderationRepo: moderation,
      groupChatRepo: groupChats,
      messageClock: () => new Date(Date.now() + clockOffset),
    });
  });

  afterEach(async () => {
    await app.close();
  });

  /** Joueur créé directement dans le dépôt (sans le coût du hachage de l'inscription). */
  async function newPlayer(username?: string): Promise<Member> {
    counter += 1;
    const player = await players.create({
      username: username ?? `membre_${String(counter).padStart(3, '0')}`,
      email: `membre${counter}@example.com`,
      passwordHash: null,
      auth0Sub: null,
    });
    const token = app.jwt.sign({ sub: player.id });
    return {
      token,
      playerId: player.id,
      headers: { authorization: `Bearer ${token}` },
      username: player.username,
      createdAt: player.createdAt.toISOString(),
    };
  }

  /** Chacun suit l'autre. */
  async function befriend(player: Member, ...others: Member[]): Promise<void> {
    for (const other of others) {
      await social.follow(player.playerId, other.playerId);
      await social.follow(other.playerId, player.playerId);
    }
  }

  function send(session: TestSession | null, method: Method, url: string, payload?: object) {
    return app.inject({ method, url, headers: session?.headers, payload });
  }

  const groupUrl = (groupId: string) => `/api/group-chats/${groupId}`;

  const create = (creator: Member, members: Member[], name = 'Sortie du dimanche', clientGroupId: string = randomUUID()) =>
    send(creator, 'POST', '/api/group-chats', {
      clientGroupId,
      name,
      memberIds: members.map(({ playerId }) => playerId),
    });

  async function createGroup(creator: Member, members: Member[], name = 'Sortie du dimanche'): Promise<DetailsBody> {
    const response = await create(creator, members, name);
    expectReply(response, 201);
    return response.json<{ group: DetailsBody }>().group;
  }

  const addMembers = (session: Member, groupId: string, added: Member[]) =>
    send(session, 'POST', `${groupUrl(groupId)}/members`, { playerIds: added.map(({ playerId }) => playerId) });
  const rename = (session: Member, groupId: string, name: string) =>
    send(session, 'PUT', `${groupUrl(groupId)}/name`, { name });
  const leave = (session: Member, groupId: string) => send(session, 'DELETE', `${groupUrl(groupId)}/members/me`);

  async function details(session: Member, groupId: string): Promise<DetailsBody> {
    const response = await send(session, 'GET', groupUrl(groupId));
    expectReply(response, 200);
    return response.json<{ group: DetailsBody }>().group;
  }

  async function summaries(session: Member): Promise<SummaryBody[]> {
    const response = await send(session, 'GET', '/api/group-chats');
    expectReply(response, 200);
    return response.json<{ groups: SummaryBody[] }>().groups;
  }

  async function summaryOf(session: Member, groupId: string): Promise<SummaryBody> {
    const summary = (await summaries(session)).find(({ id }) => id === groupId);
    if (!summary) throw new Error(`Groupe ${groupId} absent de la liste`);
    return summary;
  }

  /** Groupes créés directement dans le dépôt : le débit de la route n'en permet que 10 par heure. */
  async function seedGroups(creator: Member, members: Member[], count: number): Promise<string[]> {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const created = await groupChats.create({
        creatorId: creator.playerId,
        clientGroupId: randomUUID(),
        name: `Groupe ${index + 1}`,
        memberIds: members.map(({ playerId }) => playerId),
        hiddenIds: [],
      });
      if (typeof created === 'string') throw new Error(`Groupe non créé : ${created}`);
      ids.push(created.id);
    }
    return ids;
  }

  function sanction(member: Member, key: (typeof SANCTION_KEYS)[number]): void {
    const { status, suspendedUntil } = sanctionFor(key);
    players.setModerationStatus(member.playerId, status, suspendedUntil);
  }

  const lift = (member: Member) => players.setModerationStatus(member.playerId, 'active');

  const messagesUrl = (groupId: string) => `${groupUrl(groupId)}/messages`;
  const readStateUrl = (groupId: string) => `${groupUrl(groupId)}/read-state`;

  const sendMessage = (session: Member, groupId: string, text: string, clientMessageId: string = randomUUID()) =>
    send(session, 'POST', messagesUrl(groupId), { clientMessageId, text });

  /** Message envoyé avec succès, tel que l'API le renvoie. */
  async function write(session: Member, groupId: string, text: string): Promise<MessageBody> {
    const response = await sendMessage(session, groupId, text);
    expectReply(response, 201);
    return response.json<{ message: MessageBody }>().message;
  }

  async function readPage(session: Member, groupId: string, query = ''): Promise<PageBody> {
    const response = await send(session, 'GET', `${messagesUrl(groupId)}${query}`);
    expectReply(response, 200);
    return response.json<PageBody>();
  }

  const markRead = (session: Member, groupId: string, through: string) =>
    send(session, 'PUT', readStateUrl(groupId), { through });

  async function unreadCounts(session: Member): Promise<UnreadCountBody> {
    const response = await send(session, 'GET', '/api/messages/unread-count');
    expectReply(response, 200);
    return response.json<UnreadCountBody>();
  }

  /** Message 1 à 1, pour vérifier que la messagerie individuelle ne change pas. */
  async function writeDirect(from: Member, to: Member, text: string) {
    const response = await send(from, 'POST', `/api/friends/${to.playerId}/messages`, {
      clientMessageId: randomUUID(),
      text,
    });
    expectReply(response, 201);
    return response.json<{ message: { id: string; senderId: string; text: string; createdAt: string } }>().message;
  }

  describe('GET /api/friends/mutual', () => {
    it('liste les amis réciproques visibles, par pseudo (casse ignorée) puis identifiant', async () => {
      const lea = await newPlayer('Lea');
      const [hugo, zoe, bob, upperBob, oneWay, follower] = [
        await newPlayer('hugo'),
        await newPlayer('Zoe'),
        await newPlayer('bob'),
        await newPlayer('Bob'),
        await newPlayer('Sens_unique'),
        await newPlayer('Abonne'),
      ];
      await befriend(lea, hugo, zoe, bob, upperBob);
      await social.follow(lea.playerId, oneWay.playerId);
      await social.follow(follower.playerId, lea.playerId);
      await players.updateAccountVisibility(zoe.playerId, 'private');

      const response = await send(lea, 'GET', '/api/friends/mutual');
      expectReply(response, 200);
      const { friends } = response.json<{ friends: { id: string; username: string }[] }>();
      const bobs = [bob, upperBob].sort((a, b) => (a.playerId < b.playerId ? -1 : 1));
      expect(usernames(friends)).toEqual([...usernames(bobs), 'hugo', 'Zoe']);
      for (const friend of friends) expect(Object.keys(friend).sort()).toEqual(PLAYER_KEYS);
      expect(response.body).not.toMatch(/email|password|auth0/i);

      // Un compte privé y figure : l'amitié est réciproque.
      expect(friends.find(({ username }) => username === 'Zoe')).toMatchObject({ accountVisibility: 'private' });
      expect(friends[2]).toEqual(playerBody(hugo));
    });

    it('écarte les joueurs bloqués dans un sens ou dans l’autre et les comptes sanctionnés', async () => {
      const lea = await newPlayer('Lea');
      const [blocked, blocker] = [await newPlayer('Bloque'), await newPlayer('Bloqueur')];
      const sanctioned = {
        banni: await newPlayer('Sanction_banni'),
        demain: await newPlayer('Sanction_demain'),
        echue: await newPlayer('Sanction_echue'),
        sans_fin: await newPlayer('Sanction_sans_fin'),
      };
      await befriend(lea, blocked, blocker, ...Object.values(sanctioned));
      for (const key of SANCTION_KEYS) sanction(sanctioned[key], key);
      await moderation.block(lea.playerId, blocked.playerId);
      await moderation.block(blocker.playerId, lea.playerId);
      // Suivis recréés malgré les blocages : seul le filtre les écarte.
      await befriend(lea, blocked, blocker);

      const response = await send(lea, 'GET', '/api/friends/mutual');
      expectReply(response, 200);
      expect(usernames(response.json<{ friends: { username: string }[] }>().friends)).toEqual(['Sanction_echue']);

      await moderation.unblock(lea.playerId, blocked.playerId);
      for (const key of HIDDEN_SANCTIONS) lift(sanctioned[key]);
      const again = await send(lea, 'GET', '/api/friends/mutual');
      expect(usernames(again.json<{ friends: { username: string }[] }>().friends)).toEqual([
        'Bloque',
        'Sanction_banni',
        'Sanction_demain',
        'Sanction_echue',
        'Sanction_sans_fin',
      ]);
    });

    it('exige une session et ne se confond pas avec un profil', async () => {
      expectReply(await send(null, 'GET', '/api/friends/mutual'), 401, UNAUTHENTICATED);
      const lea = await newPlayer();
      expectReply(await send(lea, 'GET', '/api/friends/mutual'), 200, { friends: [] });
    });
  });

  describe('création', () => {
    it('crée le groupe avec l’événement created, le créateur en tête du détail', async () => {
      const [lea, hugo, zoe, sam] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Sam'),
      ];
      await befriend(lea, hugo, zoe, sam);
      const clientGroupId = randomUUID();

      const response = await create(lea, [zoe, hugo, sam], '  Sortie du dimanche  ', clientGroupId.toUpperCase());
      expectReply(response, 201);
      const { group } = response.json<{ group: DetailsBody }>();
      expect(group.id).toMatch(/^[0-9a-f-]{36}$/);
      expectReply(response, 201, {
        group: {
          id: group.id,
          name: 'Sortie du dimanche',
          createdAt: group.createdAt,
          members: [lea, hugo, sam, zoe].map((member) => ({
            player: playerBody(member),
            joinedAt: group.createdAt,
            isMe: member === lea,
          })),
        },
      });

      // Vu par Hugo : lui en tête ; même groupe dans sa liste, sans non-lu.
      expect(memberNames(await details(hugo, group.id))).toEqual(['Hugo', 'Lea', 'Sam', 'Zoe']);
      const summary = await summaryOf(hugo, group.id);
      const created = groupChats.storedMessages(group.id);
      expect(created).toHaveLength(1);
      expect(JSON.stringify(summary)).toBe(
        JSON.stringify({
          id: group.id,
          name: 'Sortie du dimanche',
          memberCount: 4,
          members: [lea, sam, zoe].map(shortPlayer),
          lastMessage: {
            id: created[0].id,
            type: 'created',
            sender: shortPlayer(lea),
            target: null,
            text: 'Sortie du dimanche',
            createdAt: group.createdAt,
            ...PLAIN,
          },
          unreadCount: 0,
        }),
      );

      // L'événement created est l'arrivée de tous : aucun member_added à la création.
      expect(created[0]).toMatchObject({ type: 'created', senderId: lea.playerId, body: 'Sortie du dimanche' });
      for (const member of [lea, hugo, sam, zoe]) {
        expect(groupChats.membershipOf(group.id, member.playerId)).toMatchObject({
          addedBy: member === lea ? null : lea.playerId,
          joinedPosition: created[0].position,
          lastReadPosition: created[0].position,
        });
      }
    });

    it('crée un groupe sans nom (champ absent ou null), retrouvé par un réessai sans nom', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const body = { clientGroupId: randomUUID(), memberIds: [hugo.playerId, zoe.playerId] };

      const first = await send(lea, 'POST', '/api/group-chats', body);
      expectReply(first, 201);
      const { group } = first.json<{ group: DetailsBody }>();
      expect(group.name).toBeNull();
      // Aucun pseudo figé : l'événement created n'a pas de texte.
      expect(await summaryOf(hugo, group.id)).toMatchObject({
        name: null,
        lastMessage: { type: 'created', text: null },
      });

      // Réessai : `null` vaut un champ absent ; un nom donne un autre contenu.
      expectReply(await send(lea, 'POST', '/api/group-chats', { ...body, name: null }), 201, first.json());
      expectReply(await send(lea, 'POST', '/api/group-chats', { ...body, name: 'Sortie' }), 409, CREATION_CONFLICT);

      // Un membre peut ensuite le nommer.
      expectReply(await rename(hugo, group.id, 'Sortie'), 204);
      expect((await details(zoe, group.id)).name).toBe('Sortie');
    });

    it('refuse un nom ou un choix d’amis invalide (400), sans rien créer', async () => {
      const [lea, hugo, zoe] = [await newPlayer(), await newPlayer(), await newPlayer()];
      await befriend(lea, hugo, zoe);
      const friends = [hugo.playerId, zoe.playerId];
      const fillers = Array.from({ length: 25 }, () => randomUUID());
      const invalidBodies: object[] = [
        { clientGroupId: randomUUID(), name: '', memberIds: friends },
        { clientGroupId: randomUUID(), name: '   ', memberIds: friends },
        { clientGroupId: randomUUID(), name: 'a'.repeat(61), memberIds: friends },
        { clientGroupId: randomUUID(), name: `Sortie${NEWLINE}du dimanche`, memberIds: friends },
        { clientGroupId: randomUUID(), name: `Sortie${TAB}du dimanche`, memberIds: friends },
        { clientGroupId: randomUUID(), name: 42, memberIds: friends },
        { clientGroupId: randomUUID(), name: 'Sortie', memberIds: [hugo.playerId] },
        { clientGroupId: randomUUID(), name: 'Sortie', memberIds: fillers },
        { clientGroupId: randomUUID(), name: 'Sortie', memberIds: [hugo.playerId, hugo.playerId.toUpperCase()] },
        { clientGroupId: randomUUID(), name: 'Sortie', memberIds: [hugo.playerId, 'zoe'] },
        { clientGroupId: 'pas-un-uuid', name: 'Sortie', memberIds: friends },
        { name: 'Sortie', memberIds: friends },
        { clientGroupId: randomUUID(), name: 'Sortie', memberIds: friends, extra: true },
        [],
      ];
      // Un créateur par corps : la création est limitée à 10 requêtes par heure et par joueur.
      for (const body of invalidBodies) {
        const creator = await newPlayer();
        await befriend(creator, hugo, zoe);
        expectReply(await send(creator, 'POST', '/api/group-chats', body), 400, INVALID_CREATION);
      }
      // Son propre identifiant parmi les amis choisis : refusé par le service, même réponse.
      expectReply(await create(lea, [hugo, lea]), 400, INVALID_CREATION);
      expect(await summaries(hugo)).toEqual([]);

      // 60 émoticônes : 60 caractères, comme char_length de PostgreSQL.
      const longest = await createGroup(lea, [hugo, zoe], EMOJI.repeat(60));
      expect(longest.name).toBe(EMOJI.repeat(60));
    });

    it('n’accepte que des amis réciproques visibles, le joueur introuvable l’emportant', async () => {
      const [lea, hugo, follower, followed, blocked, blocker] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Abonne'),
        await newPlayer('Suivi'),
        await newPlayer('Bloque'),
        await newPlayer('Bloqueur'),
      ];
      await befriend(lea, hugo, blocked, blocker);
      await social.follow(follower.playerId, lea.playerId);
      await social.follow(lea.playerId, followed.playerId);
      await moderation.block(lea.playerId, blocked.playerId);
      await moderation.block(blocker.playerId, lea.playerId);
      await befriend(lea, blocked, blocker);
      const unknown = randomUUID();

      const attempt = (memberIds: string[]) =>
        send(lea, 'POST', '/api/group-chats', { clientGroupId: randomUUID(), name: 'Sortie', memberIds });
      expectReply(await attempt([hugo.playerId, follower.playerId]), 403, NOT_MUTUAL);
      expectReply(await attempt([followed.playerId, hugo.playerId]), 403, NOT_MUTUAL);
      expectReply(await attempt([hugo.playerId, unknown]), 404, PLAYER_NOT_FOUND);
      expectReply(await attempt([hugo.playerId, blocked.playerId]), 404, PLAYER_NOT_FOUND);
      expectReply(await attempt([blocker.playerId, hugo.playerId]), 404, PLAYER_NOT_FOUND);
      // Chaque contrôle porte sur toute la liste : l'introuvable passe avant le non-ami.
      expectReply(await attempt([follower.playerId, unknown]), 404, PLAYER_NOT_FOUND);
      expectReply(await attempt([unknown, follower.playerId]), 404, PLAYER_NOT_FOUND);
      expect(await summaries(lea)).toEqual([]);
      expect(await summaries(hugo)).toEqual([]);
    });

    it('refuse un compte sanctionné tant que la sanction dure (404), pas une suspension échue', async () => {
      const [lea, hugo] = [await newPlayer(), await newPlayer()];
      await befriend(lea, hugo);
      for (const key of SANCTION_KEYS) {
        const target = await newPlayer(`Sanction_${key}`);
        await befriend(lea, target);
        sanction(target, key);
        const response = await create(lea, [hugo, target]);
        if (HIDDEN_SANCTIONS.includes(key)) expectReply(response, 404, PLAYER_NOT_FOUND);
        else expectReply(response, 201);
      }
    });

    it('renvoie le même groupe à un réessai identique, 409 pour un autre contenu', async () => {
      const [lea, hugo, zoe, sam, max] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Sam'),
        await newPlayer('Max'),
      ];
      await befriend(lea, hugo, zoe, sam, max);
      await befriend(hugo, max);
      const clientGroupId = randomUUID();
      const first = await create(lea, [hugo, zoe, sam], 'Sortie du dimanche', clientGroupId);
      expectReply(first, 201);
      const group = first.json<{ group: DetailsBody }>().group;

      // Même nom après trim, mêmes membres dans un autre ordre et en majuscules.
      const retried = await send(lea, 'POST', '/api/group-chats', {
        clientGroupId: clientGroupId.toUpperCase(),
        name: ' Sortie du dimanche ',
        memberIds: [sam.playerId.toUpperCase(), hugo.playerId, zoe.playerId],
      });
      expectReply(retried, 201, first.json());
      expect(await summaries(lea)).toHaveLength(1);
      expect(groupChats.storedMessages(group.id)).toHaveLength(1);

      expectReply(await create(lea, [hugo, zoe, sam], 'sortie du dimanche', clientGroupId), 409, CREATION_CONFLICT);
      expectReply(await create(lea, [hugo, zoe], 'Sortie du dimanche', clientGroupId), 409, CREATION_CONFLICT);
      expectReply(await create(lea, [hugo, zoe, sam, max], 'Sortie du dimanche', clientGroupId), 409, CREATION_CONFLICT);
      // Le conflit passe avant les autres contrôles, joueur introuvable compris.
      const withUnknown = await send(lea, 'POST', '/api/group-chats', {
        clientGroupId,
        name: 'Sortie du dimanche',
        memberIds: [hugo.playerId, randomUUID()],
      });
      expectReply(withUnknown, 409, CREATION_CONFLICT);

      // Renommage, ajout et suivi retiré ne changent pas le contenu de la création : le
      // réessai renvoie le détail d'aujourd'hui, sans autre contrôle.
      expectReply(await rename(zoe, group.id, 'Sortie du dimanche matin'), 204);
      expectReply(await addMembers(hugo, group.id, [max]), 204);
      await social.unfollow(hugo.playerId, lea.playerId);
      const afterChanges = await create(lea, [hugo, zoe, sam], 'Sortie du dimanche', clientGroupId);
      expectReply(afterChanges, 201);
      const current = afterChanges.json<{ group: DetailsBody }>().group;
      expect(current.id).toBe(group.id);
      expect(current.name).toBe('Sortie du dimanche matin');
      expect(memberNames(current)).toEqual(['Lea', 'Hugo', 'Max', 'Sam', 'Zoe']);

      // Le départ d'un membre de la création rend le contenu différent.
      expectReply(await leave(sam, group.id), 204);
      expectReply(await create(lea, [hugo, zoe, sam], 'Sortie du dimanche', clientGroupId), 409, CREATION_CONFLICT);

      // Un groupe supprimé n'est plus retrouvé : le même identifiant en crée un nouveau.
      for (const member of [hugo, zoe, max, lea]) expectReply(await leave(member, group.id), 204);
      await social.follow(hugo.playerId, lea.playerId);
      const recreated = await create(lea, [hugo, zoe, sam], 'Sortie du dimanche', clientGroupId);
      expectReply(recreated, 201);
      expect(recreated.json<{ group: DetailsBody }>().group.id).not.toBe(group.id);
    });

    it('sérialise deux créations identiques simultanées en un seul groupe', async () => {
      const [lea, hugo, zoe] = [await newPlayer(), await newPlayer(), await newPlayer()];
      await befriend(lea, hugo, zoe);
      const clientGroupId = randomUUID();
      const responses = await Promise.all([
        create(lea, [hugo, zoe], 'Sortie', clientGroupId),
        create(lea, [zoe, hugo], 'Sortie', clientGroupId),
      ]);
      for (const response of responses) expectReply(response, 201);
      expect(responses[0].body).toBe(responses[1].body);
      expect(await summaries(lea)).toHaveLength(1);
    });
  });

  describe('lecture d’un groupe', () => {
    it('répond le même 404 pour un groupe inconnu et pour un non-membre, et 400 pour un identifiant invalide', async () => {
      const [lea, hugo, zoe, outsider] = [await newPlayer(), await newPlayer(), await newPlayer(), await newPlayer()];
      await befriend(lea, hugo, zoe);
      await befriend(outsider, hugo);
      const group = await createGroup(lea, [hugo, zoe]);

      for (const groupId of [randomUUID(), group.id]) {
        expectReply(await send(outsider, 'GET', groupUrl(groupId)), 404, GROUP_NOT_FOUND);
        expectReply(await rename(outsider, groupId, 'Pirate'), 404, GROUP_NOT_FOUND);
        expectReply(await addMembers(outsider, groupId, [hugo]), 404, GROUP_NOT_FOUND);
        expectReply(await leave(outsider, groupId), 404, GROUP_NOT_FOUND);
      }
      expect(groupChats.storedMessages(group.id)).toHaveLength(1);

      // L'identifiant est contrôlé avant le corps ; majuscules acceptées.
      for (const groupId of ['pas-un-uuid', '123', `${group.id}x`]) {
        expectReply(await send(lea, 'GET', groupUrl(groupId)), 400, INVALID_GROUP_ID);
        expectReply(await send(lea, 'PUT', `${groupUrl(groupId)}/name`, { nom: '' }), 400, INVALID_GROUP_ID);
        expectReply(await send(lea, 'POST', `${groupUrl(groupId)}/members`, { playerIds: [] }), 400, INVALID_GROUP_ID);
        expectReply(await send(lea, 'DELETE', `${groupUrl(groupId)}/members/me`), 400, INVALID_GROUP_ID);
      }
      expect((await details(lea, group.id.toUpperCase())).id).toBe(group.id);
    });

    it('trie la liste par activité visible, sinon par arrivée du lecteur', async () => {
      const [lea, hugo, zoe, sam] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Sam'),
      ];
      await befriend(lea, hugo, zoe, sam);
      const first = await createGroup(lea, [hugo, zoe], 'Premier');
      const second = await createGroup(lea, [hugo, sam], 'Deuxième');
      const third = await createGroup(lea, [zoe, sam], 'Troisième');
      expect((await summaries(lea)).map(({ name }) => name)).toEqual(['Troisième', 'Deuxième', 'Premier']);

      // Un renommage fait remonter le groupe, sauf pour qui ne voit pas son auteur.
      expectReply(await rename(hugo, first.id, 'Premier bis'), 204);
      expect((await summaries(lea)).map(({ name }) => name)).toEqual(['Premier bis', 'Troisième', 'Deuxième']);
      await moderation.block(lea.playerId, hugo.playerId);
      expect((await summaries(lea)).map(({ name }) => name)).toEqual(['Troisième', 'Deuxième', 'Premier bis']);
      expect((await summaryOf(lea, first.id)).lastMessage?.type).toBe('created');
      expect((await summaries(zoe)).map(({ id }) => id)).toEqual([first.id, third.id]);
      expect(second.name).toBe('Deuxième');
    });
  });

  describe('renommage', () => {
    it('remplace le nom et ajoute l’événement renamed, sauf pour le nom actuel', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);

      expectReply(await rename(zoe, group.id, '  Sortie du dimanche matin  '), 204);
      expect((await details(lea, group.id)).name).toBe('Sortie du dimanche matin');
      const summary = await summaryOf(hugo, group.id);
      expect(summary.name).toBe('Sortie du dimanche matin');
      expect(summary.lastMessage).toMatchObject({
        type: 'renamed',
        sender: shortPlayer(zoe),
        target: null,
        text: 'Sortie du dimanche matin',
      });
      expect(groupChats.storedMessages(group.id)).toHaveLength(2);

      // Le nom actuel ne change rien et n'ajoute aucun événement ; la casse compte.
      expectReply(await rename(lea, group.id, ' Sortie du dimanche matin'), 204);
      expect(groupChats.storedMessages(group.id)).toHaveLength(2);
      expectReply(await rename(lea, group.id, 'sortie du dimanche matin'), 204);
      expect(groupChats.storedMessages(group.id)).toHaveLength(3);
    });

    it('refuse un nom invalide (400)', async () => {
      const [lea, hugo, zoe] = [await newPlayer(), await newPlayer(), await newPlayer()];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const invalidBodies = [
        { name: '' },
        { name: '  ' },
        { name: 'a'.repeat(61) },
        { name: `a${NEWLINE}b` },
        {},
        { name: 'A', x: 1 },
      ];
      for (const body of invalidBodies) {
        expectReply(await send(lea, 'PUT', `${groupUrl(group.id)}/name`, body), 400, INVALID_NAME);
      }
      expect(groupChats.storedMessages(group.id)).toHaveLength(1);
    });
  });

  describe('ajout de membres', () => {
    it('ajoute les amis réciproques de l’auteur de l’ajout, chacun avec son événement', async () => {
      const [lea, hugo, zoe, max, ben, privateFriend] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Max'),
        await newPlayer('Ben'),
        await newPlayer('Prive'),
      ];
      await befriend(lea, hugo, zoe);
      // Max et Ben ne sont amis que de Hugo ; l'amitié avec les autres membres n'est pas exigée.
      await befriend(hugo, max, ben, privateFriend);
      await players.updateAccountVisibility(privateFriend.playerId, 'private');
      // Un blocage entre un ajouté et un autre membre n'empêche pas l'ajout.
      await moderation.block(zoe.playerId, ben.playerId);
      const group = await createGroup(lea, [hugo, zoe]);

      expectReply(await addMembers(hugo, group.id, [max, ben, privateFriend]), 204);
      const events = groupChats.storedMessages(group.id).slice(1);
      expect(events.map(({ type, senderId, targetId }) => ({ type, senderId, targetId }))).toEqual(
        [max, ben, privateFriend].map((added) => ({ type: 'member_added', senderId: hugo.playerId, targetId: added.playerId })),
      );
      for (const [index, added] of [max, ben, privateFriend].entries()) {
        expect(groupChats.membershipOf(group.id, added.playerId)).toMatchObject({
          addedBy: hugo.playerId,
          joinedPosition: events[index].position,
          lastReadPosition: events[index].position,
        });
      }

      // Max lit à partir de son arrivée : son propre événement, sans non-lu.
      const maxView = await summaryOf(max, group.id);
      expect(maxView).toMatchObject({ memberCount: 6, unreadCount: 0 });
      expect(maxView.lastMessage).toMatchObject({ type: 'member_added', target: shortPlayer(privateFriend) });
      const ownArrival = await details(max, group.id);
      expect(ownArrival.members[0]).toMatchObject({ isMe: true, joinedAt: events[0].createdAt.toISOString() });
      // Zoe a bloqué Ben : elle ne voit ni Ben ni son ajout.
      expect(memberNames(await details(zoe, group.id))).toEqual(['Zoe', 'Hugo', 'Lea', 'Max', 'Prive']);
      expect((await summaryOf(zoe, group.id)).lastMessage).toMatchObject({ target: shortPlayer(privateFriend) });

      // Les déjà-membres sont ignorés ; s'ils le sont tous, aucune écriture.
      expectReply(await addMembers(hugo, group.id, [max, lea]), 204);
      expect(groupChats.storedMessages(group.id)).toHaveLength(4);
    });

    it('vérifie dans l’ordre : choix valide, groupe, joueur introuvable, puis amitié', async () => {
      const [lea, hugo, zoe, stranger, friend, blocked] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Inconnu'),
        await newPlayer('Ami'),
        await newPlayer('Bloque'),
      ];
      await befriend(lea, hugo, zoe, friend, blocked);
      const group = await createGroup(lea, [hugo, zoe]);
      const unknown = randomUUID();
      const attempt = (playerIds: string[]) =>
        send(lea, 'POST', `${groupUrl(group.id)}/members`, { playerIds });

      // Un joueur bloqué ou inconnu est introuvable, même déjà membre ; avant le non-ami.
      await moderation.block(lea.playerId, hugo.playerId);
      expectReply(await attempt([hugo.playerId]), 404, PLAYER_NOT_FOUND);
      expectReply(await attempt([stranger.playerId, unknown]), 404, PLAYER_NOT_FOUND);
      await moderation.unblock(lea.playerId, hugo.playerId);
      // Le blocage a retiré les suivis : Hugo, déjà membre, n'est plus ami de Lea.
      expectReply(await attempt([hugo.playerId]), 403, NOT_MUTUAL);
      expectReply(await attempt([friend.playerId, stranger.playerId]), 403, NOT_MUTUAL);
      await moderation.block(blocked.playerId, lea.playerId);
      expectReply(await attempt([blocked.playerId, friend.playerId]), 404, PLAYER_NOT_FOUND);

      // Invalides : 400 avant le 404 du groupe.
      for (const playerIds of [[], [lea.playerId], [friend.playerId, friend.playerId.toUpperCase()], ['ami']]) {
        expectReply(await send(lea, 'POST', `${groupUrl(randomUUID())}/members`, { playerIds }), 400, INVALID_ADDITION);
      }
      const extraKey = { playerIds: [friend.playerId], x: 1 };
      expectReply(await send(lea, 'POST', `${groupUrl(group.id)}/members`, extraKey), 400, INVALID_ADDITION);
      expectReply(await send(lea, 'POST', `${groupUrl(group.id)}/members`, {}), 400, INVALID_ADDITION);
      expectReply(
        await send(lea, 'POST', `${groupUrl(randomUUID())}/members`, { playerIds: [friend.playerId] }),
        404,
        GROUP_NOT_FOUND,
      );
      expect(groupChats.storedMessages(group.id)).toHaveLength(1);
    });

    it('limite le groupe à 25 membres, joueurs masqués et sanctionnés compris', async () => {
      const lea = await newPlayer('Lea');
      const friends: Member[] = [];
      for (let index = 0; index < 26; index += 1) friends.push(await newPlayer());
      await befriend(lea, ...friends);

      const group = await createGroup(lea, friends.slice(0, 23));
      expect((await summaryOf(lea, group.id)).memberCount).toBe(24);
      // 24 + 2 : complet, tout ou rien.
      expectReply(await addMembers(lea, group.id, friends.slice(23, 25)), 409, GROUP_FULL);
      expect(groupChats.membershipOf(group.id, friends[23].playerId)).toBeNull();

      // Un membre sanctionné disparaît de la vue mais compte toujours.
      sanction(friends[0], 'banni');
      expect((await summaryOf(lea, group.id)).memberCount).toBe(23);
      expectReply(await addMembers(lea, group.id, [friends[23]]), 204);
      expectReply(await addMembers(lea, group.id, [friends[24]]), 409, GROUP_FULL);
      // L'amitié passe avant la capacité ; un déjà-membre ne compte pas comme nouveau.
      const stranger = await newPlayer();
      expectReply(await addMembers(lea, group.id, [stranger]), 403, NOT_MUTUAL);
      expectReply(await addMembers(lea, group.id, [friends[1]]), 204);

      // Création à 25 membres : le maximum d'amis choisis.
      const full = await createGroup(lea, friends.slice(1, 25));
      expect((await details(lea, full.id)).members).toHaveLength(25);
      expectReply(await addMembers(lea, full.id, [friends[25]]), 409, GROUP_FULL);
    });

    it('sérialise deux ajouts simultanés à la dernière place : un seul passe', async () => {
      const lea = await newPlayer('Lea');
      const friends: Member[] = [];
      for (let index = 0; index < 25; index += 1) friends.push(await newPlayer());
      await befriend(lea, ...friends);
      const group = await createGroup(lea, friends.slice(0, 23));

      const responses = await Promise.all([
        addMembers(lea, group.id, [friends[23]]),
        addMembers(lea, group.id, [friends[24]]),
      ]);
      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([204, 409]);
      expect((await details(lea, group.id)).members).toHaveLength(25);
    });
  });

  describe('départ', () => {
    it('quitte le groupe, puis le supprime au départ du dernier membre', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);

      expectReply(await leave(zoe, group.id), 204);
      expectReply(await send(zoe, 'GET', groupUrl(group.id)), 404, GROUP_NOT_FOUND);
      expect(await summaries(zoe)).toEqual([]);
      // Départ répété : 404, que l'application traite comme un départ réussi.
      expectReply(await leave(zoe, group.id), 404, GROUP_NOT_FOUND);
      const seenByLea = await summaryOf(lea, group.id);
      expect(seenByLea.memberCount).toBe(2);
      expect(seenByLea.lastMessage).toMatchObject({ type: 'member_left', sender: shortPlayer(zoe), target: null, text: null });

      // Un membre bloqué compte : le groupe n'est supprimé qu'au départ du tout dernier.
      await moderation.block(lea.playerId, hugo.playerId);
      expectReply(await leave(lea, group.id), 204);
      expect(groupChats.storedMessages(group.id)).toHaveLength(3);
      expectReply(await leave(hugo, group.id), 204);
      expect(groupChats.storedMessages(group.id)).toEqual([]);
      for (const member of [lea, hugo, zoe]) {
        expectReply(await send(member, 'GET', groupUrl(group.id)), 404, GROUP_NOT_FOUND);
      }
    });

    it('accepte deux derniers départs simultanés, avec 204 pour les deux', async () => {
      const [lea, hugo, zoe] = [await newPlayer(), await newPlayer(), await newPlayer()];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      expectReply(await leave(zoe, group.id), 204);

      const responses = await Promise.all([leave(lea, group.id), leave(hugo, group.id)]);
      for (const response of responses) expectReply(response, 204);
      expect(groupChats.storedMessages(group.id)).toEqual([]);
    });

    it('fait repartir un membre réajouté de son nouvel ajout', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      await befriend(hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const firstArrival = groupChats.membershipOf(group.id, zoe.playerId);
      expectReply(await leave(zoe, group.id), 204);
      expectReply(await rename(lea, group.id, 'Sans Zoe'), 204);

      expectReply(await addMembers(hugo, group.id, [zoe]), 204);
      const readded = groupChats.storedMessages(group.id).at(-1);
      expect(readded).toMatchObject({ type: 'member_added', senderId: hugo.playerId, targetId: zoe.playerId });
      const membership = groupChats.membershipOf(group.id, zoe.playerId);
      expect(membership).toMatchObject({
        addedBy: hugo.playerId,
        joinedPosition: readded?.position,
        lastReadPosition: readded?.position,
      });
      expect(membership?.joinedPosition).toBeGreaterThan(firstArrival?.joinedPosition ?? Infinity);
      const zoeView = await summaryOf(zoe, group.id);
      expect(zoeView).toMatchObject({ name: 'Sans Zoe', unreadCount: 0 });
      expect(zoeView.lastMessage).toMatchObject({ id: readded?.id, type: 'member_added' });
      expect((await details(zoe, group.id)).members[0].joinedAt).toBe(readded?.createdAt.toISOString());

      // L'auteur de son arrivée lui devient masqué : aucun message visible de son historique.
      await moderation.block(zoe.playerId, hugo.playerId);
      expect((await summaryOf(zoe, group.id)).lastMessage).toBeNull();
    });
  });

  describe('joueurs masqués', () => {
    it('cache dans les deux sens les membres bloqués, sans changer l’appartenance', async () => {
      const [lea, hugo, zoe, sam] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Sam'),
      ];
      await befriend(lea, hugo, zoe, sam);
      const group = await createGroup(lea, [hugo, zoe, sam]);
      expectReply(await rename(sam, group.id, 'Renommé par Sam'), 204);

      await moderation.block(lea.playerId, sam.playerId);
      const leaView = await summaryOf(lea, group.id);
      expect(leaView).toMatchObject({ name: 'Renommé par Sam', memberCount: 3 });
      expect(usernames(leaView.members)).toEqual(['Hugo', 'Zoe']);
      expect(leaView.lastMessage).toMatchObject({ type: 'created', sender: shortPlayer(lea) });
      expect(memberNames(await details(lea, group.id))).toEqual(['Lea', 'Hugo', 'Zoe']);

      const samView = await summaryOf(sam, group.id);
      expect(samView.memberCount).toBe(3);
      expect(usernames(samView.members)).toEqual(['Hugo', 'Zoe']);
      // L'événement created vient de Lea, masquée pour Sam ; son propre renommage reste visible.
      expect(samView.lastMessage).toMatchObject({ type: 'renamed', sender: shortPlayer(sam) });
      expect(memberNames(await details(sam, group.id))).toEqual(['Sam', 'Hugo', 'Zoe']);

      const hugoView = await summaryOf(hugo, group.id);
      expect(hugoView.memberCount).toBe(4);
      expect(usernames(hugoView.members)).toEqual(['Lea', 'Sam', 'Zoe']);

      await moderation.unblock(lea.playerId, sam.playerId);
      const restored = await summaryOf(lea, group.id);
      expect(restored.memberCount).toBe(4);
      expect(restored.lastMessage).toMatchObject({ type: 'renamed', sender: shortPlayer(sam) });
    });

    it('cache un compte sanctionné tant que dure la sanction, puis le rend', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      expectReply(await rename(zoe, group.id, 'Par Zoe'), 204);

      for (const key of SANCTION_KEYS) {
        sanction(zoe, key);
        const hidden = HIDDEN_SANCTIONS.includes(key);
        const view = await summaryOf(hugo, group.id);
        expect(view.memberCount).toBe(hidden ? 2 : 3);
        expect(usernames(view.members)).toEqual(hidden ? ['Lea'] : ['Lea', 'Zoe']);
        expect(view.lastMessage?.type).toBe(hidden ? 'created' : 'renamed');
        expect(memberNames(await details(hugo, group.id))).toEqual(hidden ? ['Hugo', 'Lea'] : ['Hugo', 'Lea', 'Zoe']);
        if (hidden) expect((await send(zoe, 'GET', groupUrl(group.id))).statusCode).toBe(403);
        lift(zoe);
      }
      expect((await summaryOf(hugo, group.id)).memberCount).toBe(3);
    });
  });

  describe('plafond de 100 groupes', () => {
    it('refuse la création et l’ajout au-delà de 100 groupes par joueur', async () => {
      const [lea, hugo, zoe, max, sam, ben] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Max'),
        await newPlayer('Sam'),
        await newPlayer('Ben'),
      ];
      await befriend(lea, hugo, zoe, max, sam);
      await befriend(max, hugo, sam, ben);
      const seeded = await seedGroups(lea, [hugo, zoe], GROUP_CHAT_MAX_GROUPS_PER_PLAYER);
      expect(await summaries(hugo)).toHaveLength(GROUP_CHAT_MAX_GROUPS_PER_PLAYER);

      // Le créateur d'abord, puis les joueurs choisis.
      expectReply(await create(lea, [max, sam]), 409, CREATOR_LIMIT);
      expectReply(await create(lea, [hugo, max]), 409, CREATOR_LIMIT);
      expectReply(await create(max, [sam, hugo]), 409, MEMBER_LIMIT);
      const group = await createGroup(max, [sam, ben]);
      expectReply(await addMembers(max, group.id, [hugo]), 409, MEMBER_LIMIT);
      expect(groupChats.membershipOf(group.id, hugo.playerId)).toBeNull();

      // Un départ libère une place.
      expectReply(await leave(hugo, seeded[0]), 204);
      expectReply(await addMembers(max, group.id, [hugo]), 204);
      expectReply(await addMembers(max, group.id, [hugo]), 204);
      expectReply(await create(max, [hugo, sam]), 409, MEMBER_LIMIT);
    });
  });

  describe('messages', () => {
    it('envoie et relit l’historique du plus ancien au plus récent, événements compris, par pages', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);

      const sent = await sendMessage(hugo, group.id, '  Salut à tous  ');
      const hello = sent.json<{ message: MessageBody }>().message;
      expect(hello.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expectReply(sent, 201, {
        message: {
          id: hello.id,
          type: 'text',
          sender: shortPlayer(hugo),
          target: null,
          text: 'Salut à tous',
          createdAt: hello.createdAt,
          ...PLAIN,
        },
      });
      expectReply(await rename(zoe, group.id, 'Sortie du dimanche matin'), 204);
      const meeting = await write(lea, group.id, `Rendez-vous${NEWLINE}devant la mairie`);
      expect(meeting.text).toBe(`Rendez-vous${NEWLINE}devant la mairie`);

      const [created, , renamed] = groupChats.storedMessages(group.id);
      const history = [
        {
          id: created.id,
          type: 'created',
          sender: shortPlayer(lea),
          target: null,
          text: 'Sortie du dimanche',
          createdAt: group.createdAt,
          ...PLAIN,
        },
        hello,
        {
          id: renamed.id,
          type: 'renamed',
          sender: shortPlayer(zoe),
          target: null,
          text: 'Sortie du dimanche matin',
          createdAt: renamed.createdAt.toISOString(),
          ...PLAIN,
        },
        meeting,
      ];
      for (const member of [lea, hugo, zoe]) {
        expectReply(await send(member, 'GET', messagesUrl(group.id)), 200, { messages: history, nextCursor: null });
      }

      // Page suivante : avant le plus ancien message de la page, jusqu'à épuisement.
      const newest = await readPage(zoe, group.id, '?limit=2');
      expect(newest).toEqual({ messages: history.slice(2), nextCursor: renamed.id });
      expect(await readPage(zoe, group.id, `?limit=2&before=${newest.nextCursor}`)).toEqual({
        messages: history.slice(0, 2),
        nextCursor: null,
      });
      expect(await readPage(zoe, group.id, `?limit=1&before=${renamed.id.toUpperCase()}`)).toEqual({
        messages: [hello],
        nextCursor: hello.id,
      });
      expect(await readPage(zoe, group.id, `?before=${created.id}`)).toEqual({ messages: [], nextCursor: null });
    });

    it('renvoie 30 messages par défaut et 50 au plus', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      for (let index = 1; index <= 51; index += 1) {
        await write(index % 2 === 0 ? hugo : lea, group.id, `Message ${index}`);
      }

      // 52 messages avec l'événement created.
      const byDefault = await readPage(zoe, group.id);
      expect(byDefault.messages.map(({ text }) => text)).toEqual(
        Array.from({ length: 30 }, (_, index) => `Message ${index + 22}`),
      );
      expect(byDefault.nextCursor).toBe(byDefault.messages[0].id);
      const largest = await readPage(zoe, group.id, '?limit=50');
      expect(largest.messages.map(({ text }) => text)).toEqual(
        Array.from({ length: 50 }, (_, index) => `Message ${index + 2}`),
      );
      const rest = await readPage(zoe, group.id, `?limit=50&before=${largest.nextCursor}`);
      expect(lines(rest.messages)).toEqual([
        ['created', 'Lea', null, 'Sortie du dimanche'],
        ['text', 'Lea', null, 'Message 1'],
      ]);
      expect(rest.nextCursor).toBeNull();
    });

    it('dédoublonne un réessai identique, même simultané, et refuse un autre texte ou un autre groupe (409)', async () => {
      const [lea, hugo, zoe, sam] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Sam'),
      ];
      await befriend(lea, hugo, zoe, sam);
      const group = await createGroup(lea, [hugo, zoe]);
      const other = await createGroup(lea, [hugo, sam], 'Autre sortie');
      const clientMessageId = randomUUID();

      const twins = await Promise.all([
        sendMessage(hugo, group.id, 'Salut', clientMessageId),
        sendMessage(hugo, group.id, 'Salut', clientMessageId),
      ]);
      for (const response of twins) expectReply(response, 201);
      expect(twins[0].body).toBe(twins[1].body);
      // Réessai plus tard : texte comparé après trim, identifiant en majuscules.
      expectReply(await sendMessage(hugo, group.id, '  Salut ', clientMessageId.toUpperCase()), 201, twins[0].json());

      expectReply(await sendMessage(hugo, group.id, 'Salut !', clientMessageId), 409, MESSAGE_CONFLICT);
      expectReply(await sendMessage(hugo, other.id, 'Salut', clientMessageId), 409, MESSAGE_CONFLICT);
      // L'identifiant d'envoi est propre à chaque joueur et indépendant de la messagerie 1 à 1.
      expectReply(await sendMessage(lea, group.id, 'Salut', clientMessageId), 201);
      const direct = await send(hugo, 'POST', `/api/friends/${lea.playerId}/messages`, { clientMessageId, text: 'Salut' });
      expectReply(direct, 201);

      expect(groupChats.storedMessages(group.id).map(({ type, senderId }) => [type, senderId])).toEqual([
        ['created', lea.playerId],
        ['text', hugo.playerId],
        ['text', lea.playerId],
      ]);
      expect(groupChats.storedMessages(other.id)).toHaveLength(1);
    });

    it('refuse un texte invalide (400) avant la discussion introuvable, en comptant les caractères', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const invalidBodies: object[] = [
        { clientMessageId: randomUUID(), text: '' },
        { clientMessageId: randomUUID(), text: `  ${NEWLINE}  ` },
        { clientMessageId: randomUUID(), text: 'a'.repeat(2001) },
        { clientMessageId: randomUUID(), text: EMOJI.repeat(2001) },
        { clientMessageId: randomUUID(), text: `a${TAB}b` },
        { clientMessageId: randomUUID(), text: `a${CARRIAGE_RETURN}b` },
        { clientMessageId: randomUUID(), text: `a${NUL}b` },
        { clientMessageId: randomUUID(), text: `a${LONE_SURROGATE}b` },
        { clientMessageId: randomUUID(), text: 42 },
        { text: 'Salut' },
        { clientMessageId: 'pas-un-uuid', text: 'Salut' },
        { clientMessageId: randomUUID(), text: 'Salut', extra: true },
        [],
      ];
      for (const body of invalidBodies) {
        expectReply(await send(lea, 'POST', messagesUrl(randomUUID()), body), 400, INVALID_MESSAGE);
        expectReply(await send(lea, 'POST', messagesUrl(group.id), body), 400, INVALID_MESSAGE);
      }
      // L'identifiant de la discussion passe avant le corps.
      expectReply(await send(lea, 'POST', messagesUrl('pas-un-uuid'), {}), 400, INVALID_GROUP_ID);
      expect(groupChats.storedMessages(group.id)).toHaveLength(1);

      // Bornes comprises, en points de code : 2 000 émoticônes passent.
      for (const text of ['a', 'a'.repeat(2000), EMOJI.repeat(2000)]) {
        expect((await write(hugo, group.id, text)).text).toBe(text);
      }
    });

    it('accepte un envoi de plus de 8 Kio, refuse au-delà de 16 Kio (413)', async () => {
      const [lea, hugo, zoe] = [await newPlayer(), await newPlayer(), await newPlayer()];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);

      // 2 000 « é » échappés en JSON, 6 octets chacun : un texte valide de plus de 8 Kio.
      const payload = `{"clientMessageId":"${randomUUID()}","text":"${`${BACKSLASH}u00e9`.repeat(2000)}"}`;
      expect(Buffer.byteLength(payload)).toBeGreaterThan(8 * 1024);
      const accepted = await app.inject({
        method: 'POST',
        url: messagesUrl(group.id),
        headers: { ...lea.headers, 'content-type': 'application/json' },
        payload,
      });
      expectReply(accepted, 201);
      expect(accepted.json<{ message: MessageBody }>().message.text).toBe(E_ACUTE.repeat(2000));

      const tooLarge = await send(lea, 'POST', messagesUrl(group.id), {
        clientMessageId: randomUUID(),
        text: 'x'.repeat(16 * 1024),
      });
      expectReply(tooLarge, 413);
      expect(tooLarge.json()).toMatchObject({ code: 'FST_ERR_CTP_BODY_TOO_LARGE' });
    });

    it('répond le même 404 à un non-membre et pour un groupe inconnu, réessai après un départ compris', async () => {
      const [lea, hugo, zoe, outsider] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Intrus'),
      ];
      await befriend(lea, hugo, zoe);
      await befriend(outsider, hugo);
      const group = await createGroup(lea, [hugo, zoe]);
      const hello = await write(hugo, group.id, 'Salut');

      for (const groupId of [randomUUID(), group.id]) {
        expectReply(await send(outsider, 'GET', messagesUrl(groupId)), 404, GROUP_NOT_FOUND);
        expectReply(await sendMessage(outsider, groupId, 'Coucou'), 404, GROUP_NOT_FOUND);
        expectReply(await markRead(outsider, groupId, hello.id), 404, GROUP_NOT_FOUND);
      }
      expect(groupChats.storedMessages(group.id)).toHaveLength(2);

      // Partie, Zoe n'écrit ni ne lit plus, même en réessayant un envoi ; son message reste aux autres.
      const clientMessageId = randomUUID();
      expectReply(await sendMessage(zoe, group.id, 'À bientôt', clientMessageId), 201);
      expectReply(await leave(zoe, group.id), 204);
      expectReply(await sendMessage(zoe, group.id, 'À bientôt', clientMessageId), 404, GROUP_NOT_FOUND);
      expectReply(await send(zoe, 'GET', messagesUrl(group.id)), 404, GROUP_NOT_FOUND);
      expectReply(await markRead(zoe, group.id, hello.id), 404, GROUP_NOT_FOUND);
      expect(lines((await readPage(lea, group.id)).messages).slice(-2)).toEqual([
        ['text', 'Zoe', null, 'À bientôt'],
        ['member_left', 'Zoe', null, null],
      ]);

      // L'identifiant de la discussion est contrôlé en premier ; majuscules acceptées.
      for (const groupId of ['pas-un-uuid', `${group.id}x`]) {
        expectReply(await send(lea, 'GET', `${messagesUrl(groupId)}?limit=0`), 400, INVALID_GROUP_ID);
        expectReply(await send(lea, 'POST', messagesUrl(groupId), {}), 400, INVALID_GROUP_ID);
        expectReply(await send(lea, 'PUT', readStateUrl(groupId), {}), 400, INVALID_GROUP_ID);
      }
      expect((await readPage(lea, group.id.toUpperCase())).messages).toHaveLength(4);
      expectReply(await markRead(lea, group.id.toUpperCase(), hello.id.toUpperCase()), 204);
    });

    it('refuse des paramètres de page invalides (400) ; un repère inconnu ou d’un autre groupe donne une page vide', async () => {
      const [lea, hugo, zoe] = [await newPlayer(), await newPlayer(), await newPlayer()];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const other = await createGroup(lea, [zoe, hugo], 'Autre sortie');
      const elsewhere = await write(hugo, other.id, 'Ailleurs');

      const queries = [
        '?limit=0',
        '?limit=51',
        '?limit=1.5',
        '?limit=abc',
        '?limit=',
        '?limit=10&limit=20',
        '?before=pas-un-uuid',
        '?before=',
        '?page=2',
      ];
      for (const query of queries) {
        expectReply(await send(lea, 'GET', `${messagesUrl(group.id)}${query}`), 400, INVALID_PAGE);
        expectReply(await send(lea, 'GET', `${messagesUrl(randomUUID())}${query}`), 400, INVALID_PAGE);
      }

      for (const before of [randomUUID(), elsewhere.id]) {
        expect(await readPage(lea, group.id, `?before=${before}`)).toEqual({ messages: [], nextCursor: null });
      }
      expect((await readPage(lea, group.id, '?limit=1')).messages).toHaveLength(1);
      expect((await readPage(lea, group.id, '?limit=50')).messages).toHaveLength(1);
    });

    it('ne montre rien d’antérieur à l’arrivée, et fait repartir un membre réajouté de son nouvel ajout', async () => {
      const [lea, hugo, zoe, max] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Max'),
      ];
      await befriend(lea, hugo, zoe, max);
      await befriend(hugo, max);
      const group = await createGroup(lea, [hugo, zoe]);
      const earlier = await write(hugo, group.id, 'Avant Max');
      expectReply(await addMembers(lea, group.id, [max]), 204);
      const welcome = await write(hugo, group.id, 'Bienvenue Max');

      const maxPage = await readPage(max, group.id);
      expect(lines(maxPage.messages)).toEqual([
        ['member_added', 'Lea', 'Max', null],
        ['text', 'Hugo', null, 'Bienvenue Max'],
      ]);
      expect(maxPage.nextCursor).toBeNull();
      expect(await readPage(max, group.id, '?limit=1')).toEqual({ messages: [welcome], nextCursor: welcome.id });
      expect(await readPage(max, group.id, `?before=${welcome.id}`)).toEqual({
        messages: [maxPage.messages[0]],
        nextCursor: null,
      });
      // Repère antérieur à son arrivée : page vide, et repère de lecture introuvable.
      expect(await readPage(max, group.id, `?before=${earlier.id}`)).toEqual({ messages: [], nextCursor: null });
      expectReply(await markRead(max, group.id, earlier.id), 404, MESSAGE_NOT_FOUND);
      expect(await unreadCounts(max)).toEqual({ unreadCount: 0, groupUnreadCount: 1 });

      // Parti puis réajouté par Hugo : rien de son premier passage ni de son absence.
      expectReply(await leave(max, group.id), 204);
      await write(lea, group.id, 'Sans Max');
      expectReply(await addMembers(hugo, group.id, [max]), 204);
      expect(lines((await readPage(max, group.id)).messages)).toEqual([['member_added', 'Hugo', 'Max', null]]);
      expect(await readPage(max, group.id, `?before=${welcome.id}`)).toEqual({ messages: [], nextCursor: null });
      expectReply(await markRead(max, group.id, welcome.id), 404, MESSAGE_NOT_FOUND);
      expect(await unreadCounts(max)).toEqual({ unreadCount: 0, groupUnreadCount: 0 });

      // Les autres membres gardent tout l'historique.
      expect(lines((await readPage(zoe, group.id)).messages).map(([type]) => type)).toEqual([
        'created',
        'text',
        'member_added',
        'text',
        'member_left',
        'text',
        'member_added',
      ]);
    });

    it('compte les non-lus des autres au-delà du repère de lecture, qui ne recule jamais', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: 0 });

      const first = await write(hugo, group.id, 'Premier');
      await write(hugo, group.id, 'Deuxième');
      expectReply(await rename(zoe, group.id, 'Sortie longue'), 204);
      const renamed = groupChats.storedMessages(group.id).at(-1);
      if (!renamed) throw new Error('Renommage absent');
      await write(lea, group.id, 'De Lea');

      // Ni ses propres messages ni les événements ne comptent.
      expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: 2 });
      expect(await unreadCounts(hugo)).toEqual({ unreadCount: 0, groupUnreadCount: 1 });
      expect(await unreadCounts(zoe)).toEqual({ unreadCount: 0, groupUnreadCount: 3 });
      expect((await summaryOf(zoe, group.id)).unreadCount).toBe(3);

      expectReply(await markRead(lea, group.id, first.id), 204);
      expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: 1 });
      // Un événement est un repère valable ; un repère plus ancien ne fait rien reculer.
      expectReply(await markRead(lea, group.id, renamed.id), 204);
      expectReply(await markRead(lea, group.id, first.id), 204);
      expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: 0 });
      expect(groupChats.membershipOf(group.id, lea.playerId)?.lastReadPosition).toBe(renamed.position);

      // Envoyer ne déplace pas son repère ; marquer deux fois revient au même.
      const third = await write(hugo, group.id, 'Troisième');
      await write(lea, group.id, 'Réponse de Lea');
      expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: 1 });
      expectReply(await markRead(lea, group.id, third.id), 204);
      expectReply(await markRead(lea, group.id, third.id), 204);
      expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: 0 });

      // Repère inconnu ou d'un autre groupe : 404 ; corps invalide : 400 avant la discussion.
      const other = await createGroup(lea, [hugo, zoe], 'Autre sortie');
      const elsewhere = await write(hugo, other.id, 'Ailleurs');
      expectReply(await markRead(lea, group.id, elsewhere.id), 404, MESSAGE_NOT_FOUND);
      expectReply(await markRead(lea, group.id, randomUUID()), 404, MESSAGE_NOT_FOUND);
      expectReply(await markRead(lea, randomUUID(), third.id), 404, GROUP_NOT_FOUND);
      for (const body of [{ through: 'pas-un-uuid' }, {}, { through: third.id, extra: 1 }, []]) {
        expectReply(await send(lea, 'PUT', readStateUrl(randomUUID()), body), 400, INVALID_READ_MARK);
      }

      // groupUnreadCount est la somme des unreadCount de la liste des groupes.
      expect(await unreadCounts(zoe)).toEqual({ unreadCount: 0, groupUnreadCount: 6 });
      const listed = (await summaries(zoe)).map(({ unreadCount }) => unreadCount);
      expect(listed.sort()).toEqual([1, 5]);
    });

    it('cache dans les deux sens les messages et les événements d’un membre bloqué, puis les rend à leur place', async () => {
      const [lea, hugo, zoe, sam, ben, max] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Sam'),
        await newPlayer('Ben'),
        await newPlayer('Max'),
      ];
      await befriend(lea, hugo, zoe, sam);
      await befriend(sam, ben);
      await befriend(hugo, max);
      const group = await createGroup(lea, [hugo, zoe, sam]);
      await write(hugo, group.id, 'De Hugo');
      const fromSam = await write(sam, group.id, 'De Sam');
      const fromLea = await write(lea, group.id, 'De Lea');
      // Page lue avant le blocage : son repère est le message de Sam.
      expect(await readPage(lea, group.id, '?limit=2')).toEqual({ messages: [fromSam, fromLea], nextCursor: fromSam.id });

      await moderation.block(lea.playerId, sam.playerId);
      // Max a bloqué Lea : son ajout lui est masqué (joueur ajouté), pas aux autres.
      await moderation.block(max.playerId, lea.playerId);
      expectReply(await addMembers(hugo, group.id, [max]), 204);
      // L'ajout de Ben par Sam est masqué pour Lea (auteur bloqué).
      expectReply(await addMembers(sam, group.id, [ben]), 204);
      await write(sam, group.id, 'Encore Sam');

      expect(lines((await readPage(lea, group.id)).messages)).toEqual([
        ['created', 'Lea', null, 'Sortie du dimanche'],
        ['text', 'Hugo', null, 'De Hugo'],
        ['text', 'Lea', null, 'De Lea'],
      ]);
      expect(lines((await readPage(sam, group.id)).messages)).toEqual([
        ['text', 'Hugo', null, 'De Hugo'],
        ['text', 'Sam', null, 'De Sam'],
        ['member_added', 'Hugo', 'Max', null],
        ['member_added', 'Sam', 'Ben', null],
        ['text', 'Sam', null, 'Encore Sam'],
      ]);
      expect((await readPage(zoe, group.id)).messages).toHaveLength(7);
      expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: 1 });
      expect(await unreadCounts(sam)).toEqual({ unreadCount: 0, groupUnreadCount: 1 });
      expect(await unreadCounts(zoe)).toEqual({ unreadCount: 0, groupUnreadCount: 4 });

      // Un repère masqué depuis reste valable, pour la page suivante comme pour la lecture.
      const older = await readPage(lea, group.id, `?before=${fromSam.id}`);
      expect(lines(older.messages)).toEqual([
        ['created', 'Lea', null, 'Sortie du dimanche'],
        ['text', 'Hugo', null, 'De Hugo'],
      ]);
      expect(older.nextCursor).toBeNull();
      expectReply(await markRead(lea, group.id, fromSam.id), 204);
      expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: 0 });
      // Le blocage ne change pas l'appartenance.
      expect(groupChats.membershipOf(group.id, sam.playerId)).not.toBeNull();

      // Levé, tout revient à sa place ; l'ajout de Max reste masqué tant qu'il bloque Lea.
      await moderation.unblock(lea.playerId, sam.playerId);
      expect(lines((await readPage(lea, group.id)).messages)).toEqual([
        ['created', 'Lea', null, 'Sortie du dimanche'],
        ['text', 'Hugo', null, 'De Hugo'],
        ['text', 'Sam', null, 'De Sam'],
        ['text', 'Lea', null, 'De Lea'],
        ['member_added', 'Sam', 'Ben', null],
        ['text', 'Sam', null, 'Encore Sam'],
      ]);
      expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: 1 });
      expect(await unreadCounts(sam)).toEqual({ unreadCount: 0, groupUnreadCount: 2 });
    });

    it('cache les messages d’un compte sanctionné tant que dure la sanction, puis les rend', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      await write(hugo, group.id, 'De Hugo');
      const fromZoe = await write(zoe, group.id, 'De Zoe');
      expectReply(await rename(zoe, group.id, 'Par Zoe'), 204);

      for (const key of SANCTION_KEYS) {
        sanction(zoe, key);
        const hidden = HIDDEN_SANCTIONS.includes(key);
        const authors = lines((await readPage(lea, group.id)).messages).map(([, author]) => author);
        expect(authors).toEqual(hidden ? ['Lea', 'Hugo'] : ['Lea', 'Hugo', 'Zoe', 'Zoe']);
        expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: hidden ? 1 : 2 });
        if (hidden) {
          // Le compte sanctionné lui-même est refusé par authenticate.
          expectReply(await send(zoe, 'GET', messagesUrl(group.id)), 403);
          expectReply(await sendMessage(zoe, group.id, 'Toujours là ?'), 403);
          expectReply(await markRead(zoe, group.id, fromZoe.id), 403);
        }
        lift(zoe);
      }
      expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: 2 });

      // Pendant la sanction, son message reste un repère valable ; tout revient à la levée.
      sanction(zoe, 'banni');
      expectReply(await markRead(lea, group.id, fromZoe.id), 204);
      expect(lines((await readPage(lea, group.id, `?before=${fromZoe.id}`)).messages)).toEqual([
        ['created', 'Lea', null, 'Sortie du dimanche'],
        ['text', 'Hugo', null, 'De Hugo'],
      ]);
      lift(zoe);
      expect(await unreadCounts(lea)).toEqual({ unreadCount: 0, groupUnreadCount: 0 });
      expect(lines((await readPage(lea, group.id)).messages).map(([, author]) => author)).toEqual([
        'Lea',
        'Hugo',
        'Zoe',
        'Zoe',
      ]);
    });

    it('GET /api/messages/unread-count : unreadCount reste le 1 à 1, groupUnreadCount s’y ajoute ; la boîte ne change pas', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      expectReply(await send(lea, 'GET', '/api/messages/unread-count'), 200, { unreadCount: 0, groupUnreadCount: 0 });

      const direct = await writeDirect(hugo, lea, 'En privé');
      const group = await createGroup(lea, [hugo, zoe]);
      await write(hugo, group.id, 'Un');
      await write(zoe, group.id, 'Deux');
      const last = await write(hugo, group.id, 'Trois');

      expectReply(await send(lea, 'GET', '/api/messages/unread-count'), 200, { unreadCount: 1, groupUnreadCount: 3 });
      expectReply(await send(hugo, 'GET', '/api/messages/unread-count'), 200, { unreadCount: 0, groupUnreadCount: 1 });
      // La boîte de réception ne liste que la conversation 1 à 1, dans son format habituel.
      const inbox = await send(lea, 'GET', '/api/messages/inbox');
      expectReply(inbox, 200);
      expect(inbox.json()).toEqual({
        conversations: [{ peer: shortPlayer(hugo), lastMessage: direct, unreadCount: 1 }],
        nextCursor: null,
      });

      expectReply(await markRead(lea, group.id, last.id), 204);
      expectReply(await send(lea, 'GET', '/api/messages/unread-count'), 200, { unreadCount: 1, groupUnreadCount: 0 });
      expectReply(
        await send(lea, 'PUT', `/api/friends/${hugo.playerId}/messages/read-state`, { through: direct.id }),
        204,
      );
      expectReply(await send(lea, 'GET', '/api/messages/unread-count'), 200, { unreadCount: 0, groupUnreadCount: 0 });
    });

    it('limite les envois à 60 par minute et par joueur, refus compris ; lecture et repère sans limite', async () => {
      const [lea, hugo, zoe] = [await newPlayer(), await newPlayer(), await newPlayer()];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      for (let attempt = 0; attempt < 30; attempt += 1) {
        expectReply(await sendMessage(lea, group.id, ''), 400, INVALID_MESSAGE);
      }
      for (let attempt = 0; attempt < 30; attempt += 1) await write(lea, group.id, `Message ${attempt}`);
      const limited = await sendMessage(lea, group.id, 'De trop');
      expectReply(limited, 429);
      expect(limited.headers['retry-after']).toBeDefined();

      // Compteur propre à chaque joueur.
      const last = await write(hugo, group.id, 'Hugo écrit encore');
      for (let attempt = 0; attempt < 65; attempt += 1) {
        expectReply(await send(lea, 'GET', `${messagesUrl(group.id)}?limit=1`), 200);
        expectReply(await markRead(lea, group.id, last.id), 204);
      }
    });
  });

  describe('répondre, modifier et supprimer un message', () => {
    const MINUTE = 60 * 1000;
    const OWN_MESSAGE_NOT_FOUND = { error: 'Message introuvable.', code: 'MESSAGE_NOT_FOUND' };
    const EDIT_WINDOW_CLOSED = {
      error: 'Le délai de 15 minutes pour modifier ce message est passé.',
      code: 'EDIT_WINDOW_CLOSED',
    };
    const MESSAGE_DELETED = { error: 'Ce message a été supprimé.', code: 'MESSAGE_DELETED' };
    const REPLY_UNAVAILABLE = {
      error: 'Le message auquel tu réponds n’est plus disponible.',
      code: 'REPLY_UNAVAILABLE',
    };

    const reply = (session: Member, groupId: string, text: string, replyToId: string) =>
      send(session, 'POST', messagesUrl(groupId), { clientMessageId: randomUUID(), text, replyToId });
    const editMessage = (session: Member, groupId: string, messageId: string, text: unknown) =>
      send(session, 'PATCH', `${messagesUrl(groupId)}/${messageId}`, { text });
    const deleteMessage = (session: Member, groupId: string, messageId: string) =>
      send(session, 'DELETE', `${messagesUrl(groupId)}/${messageId}`);

    async function replyTo(session: Member, groupId: string, text: string, replyToId: string): Promise<MessageBody> {
      const response = await reply(session, groupId, text, replyToId);
      expectReply(response, 201);
      return response.json<{ message: MessageBody }>().message;
    }

    /** Message de la page la plus récente du lecteur, par identifiant. */
    async function seenBy(session: Member, groupId: string, messageId: string): Promise<MessageBody | undefined> {
      return (await readPage(session, groupId)).messages.find(({ id }) => id === messageId);
    }

    it('répond à un message du groupe, avec l’auteur et un extrait de 160 caractères du message cité', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const long = `${'On part à 9 h. '.repeat(15)}Fin.`;
      const question = await write(lea, group.id, long);

      const sent = await reply(hugo, group.id, '  Je serai là  ', question.id.toUpperCase());
      const answer = sent.json<{ message: MessageBody }>().message;
      expectReply(sent, 201, {
        message: {
          id: answer.id,
          type: 'text',
          sender: shortPlayer(hugo),
          target: null,
          text: 'Je serai là',
          createdAt: answer.createdAt,
          editedAt: null,
          deleted: false,
          replyTo: {
            id: question.id,
            sender: shortPlayer(lea),
            text: Array.from(long).slice(0, 160).join(''),
            state: 'visible',
          },
        },
      });
      expect(question).toMatchObject(PLAIN);
      for (const member of [lea, hugo, zoe]) expect(await seenBy(member, group.id, answer.id)).toEqual(answer);
      // L'aperçu de la liste porte les mêmes champs.
      expect((await summaryOf(zoe, group.id)).lastMessage).toEqual(answer);

      // `replyToId` absent ou null : un message ordinaire ; tout autre format : 400.
      const plain = await send(lea, 'POST', messagesUrl(group.id), {
        clientMessageId: randomUUID(),
        text: 'Sans réponse',
        replyToId: null,
      });
      expectReply(plain, 201);
      expect(plain.json<{ message: MessageBody }>().message.replyTo).toBeNull();
      expectReply(await reply(lea, group.id, 'x', 'pas-un-uuid'), 400, INVALID_MESSAGE);
    });

    it('refuse une réponse à un message indisponible (409 REPLY_UNAVAILABLE), sans rien écrire', async () => {
      const [lea, hugo, zoe, max] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Max'),
      ];
      await befriend(lea, hugo, zoe, max);
      const group = await createGroup(lea, [hugo, zoe]);
      const other = await createGroup(lea, [hugo, zoe], 'Autre groupe');
      const elsewhere = await write(hugo, other.id, 'Autre groupe');
      const removed = await write(hugo, group.id, 'Bientôt supprimé');
      expectReply(await deleteMessage(hugo, group.id, removed.id), 204);
      const beforeMax = await write(zoe, group.id, 'Avant l’arrivée de Max');
      expectReply(await addMembers(lea, group.id, [max]), 204);
      const fromZoe = await write(zoe, group.id, 'Après l’arrivée de Max');
      const [created] = groupChats.storedMessages(group.id);
      await moderation.block(zoe.playerId, max.playerId);

      const refused: [Member, string][] = [
        [lea, randomUUID()],
        [lea, elsewhere.id],
        [lea, removed.id],
        [lea, created.id],
        [max, beforeMax.id],
        [max, fromZoe.id],
      ];
      const before = groupChats.storedMessages(group.id).length;
      for (const [author, replyToId] of refused) {
        expectReply(await reply(author, group.id, 'Réponse', replyToId), 409, REPLY_UNAVAILABLE);
      }
      expect(groupChats.storedMessages(group.id)).toHaveLength(before);
      // Un compte sanctionné est indisponible comme un joueur bloqué.
      sanction(hugo, 'banni');
      const fromHugo = groupChats.storedMessages(group.id).find(({ senderId }) => senderId === hugo.playerId);
      expect(fromHugo).toBeDefined();
      expectReply(await reply(lea, group.id, 'Réponse', fromHugo?.id ?? ''), 409, REPLY_UNAVAILABLE);
    });

    it('montre à chaque lecteur le message cité selon ce qu’il voit : visible, supprimé ou indisponible', async () => {
      const [lea, hugo, zoe, max] = [
        await newPlayer('Lea'),
        await newPlayer('Hugo'),
        await newPlayer('Zoe'),
        await newPlayer('Max'),
      ];
      await befriend(lea, hugo, zoe, max);
      const group = await createGroup(lea, [hugo, zoe]);
      const question = await write(zoe, group.id, 'Qui vient ?');
      expectReply(await addMembers(lea, group.id, [max]), 204);
      const answer = await replyTo(lea, group.id, 'Moi', question.id);
      const unavailable = { id: question.id, sender: null, text: null, state: 'unavailable' };

      // Max est arrivé après la question : il lit la réponse, sans l'auteur ni le texte cités.
      expect((await seenBy(max, group.id, answer.id))?.replyTo).toEqual(unavailable);
      // Hugo bloque Zoe : la question disparaît pour lui, la réponse de Lea reste.
      await moderation.block(hugo.playerId, zoe.playerId);
      expect(await seenBy(hugo, group.id, question.id)).toBeUndefined();
      expect((await seenBy(hugo, group.id, answer.id))?.replyTo).toEqual(unavailable);
      expect((await summaryOf(hugo, group.id)).lastMessage?.replyTo).toEqual(unavailable);
      // Zoe voit son propre message cité.
      expect((await seenBy(zoe, group.id, answer.id))?.replyTo).toMatchObject({ state: 'visible', text: 'Qui vient ?' });

      // Supprimé : son auteur reste, sans texte ; toujours indisponible pour Max et Hugo.
      expectReply(await deleteMessage(zoe, group.id, question.id), 204);
      expect((await seenBy(lea, group.id, answer.id))?.replyTo).toEqual({
        id: question.id,
        sender: shortPlayer(zoe),
        text: null,
        state: 'deleted',
      });
      expect((await seenBy(max, group.id, answer.id))?.replyTo).toEqual(unavailable);
      expect((await seenBy(hugo, group.id, answer.id))?.replyTo).toEqual(unavailable);
    });

    it('modifie son message pendant 15 minutes, à sa place, puis refuse (409 EDIT_WINDOW_CLOSED)', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const first = await write(hugo, group.id, 'Rendez-vous à 9 h');
      const second = await write(zoe, group.id, 'D’accord');

      clockOffset = 14 * MINUTE;
      const response = await editMessage(hugo, group.id, first.id, `  Rendez-vous${NEWLINE}à 10 h  `);
      const edited = response.json<{ message: MessageBody }>().message;
      expectReply(response, 200, {
        message: { ...first, text: `Rendez-vous${NEWLINE}à 10 h`, editedAt: edited.editedAt },
      });
      expect(Date.parse(edited.editedAt ?? '')).toBeGreaterThanOrEqual(Date.parse(first.createdAt) + 14 * MINUTE);
      // Il garde sa place, et les autres lisent le nouveau texte.
      expect(lines((await readPage(zoe, group.id)).messages).slice(1)).toEqual([
        ['text', 'Hugo', null, `Rendez-vous${NEWLINE}à 10 h`],
        ['text', 'Zoe', null, second.text],
      ]);

      // Même texte : 200 sans nouvelle heure de modification, même après le délai (réessai).
      clockOffset = 30 * MINUTE;
      expectReply(await editMessage(hugo, group.id, first.id, `Rendez-vous${NEWLINE}à 10 h`), 200, {
        message: edited,
      });
      expectReply(await editMessage(hugo, group.id, first.id, 'Rendez-vous à 11 h'), 409, EDIT_WINDOW_CLOSED);
      clockOffset = 15 * MINUTE;
      expectReply(await editMessage(hugo, group.id, first.id, 'Rendez-vous à 11 h'), 409, EDIT_WINDOW_CLOSED);
    });

    it('ne modifie ni ne supprime que ses propres messages texte du groupe (404 MESSAGE_NOT_FOUND)', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const other = await createGroup(lea, [hugo, zoe], 'Autre groupe');
      const fromZoe = await write(zoe, group.id, 'Message de Zoe');
      const mineElsewhere = await write(hugo, other.id, 'Dans l’autre groupe');
      const [created] = groupChats.storedMessages(group.id);

      for (const messageId of [fromZoe.id, mineElsewhere.id, created.id, randomUUID()]) {
        expectReply(await editMessage(hugo, group.id, messageId, 'Piraté'), 404, OWN_MESSAGE_NOT_FOUND);
        expectReply(await deleteMessage(hugo, group.id, messageId), 404, OWN_MESSAGE_NOT_FOUND);
      }
      expect(await seenBy(lea, group.id, fromZoe.id)).toEqual(fromZoe);

      // Les contrôles du groupe passent avant : identifiants, appartenance, texte.
      const outsider = await newPlayer('Max');
      const mine = await write(hugo, group.id, 'À moi');
      expectReply(await editMessage(outsider, group.id, mine.id, 'x'), 404, GROUP_NOT_FOUND);
      expectReply(await deleteMessage(outsider, group.id, mine.id), 404, GROUP_NOT_FOUND);
      expectReply(await editMessage(hugo, 'pas-un-uuid', mine.id, 'x'), 400, INVALID_GROUP_ID);
      expectReply(await deleteMessage(hugo, 'pas-un-uuid', 'pas-un-uuid'), 400, INVALID_GROUP_ID);
      const invalidMessageId = { error: INVALID_MESSAGE_ID };
      expectReply(await editMessage(hugo, group.id, 'pas-un-uuid', 'x'), 400, invalidMessageId);
      expectReply(await deleteMessage(hugo, group.id, 'pas-un-uuid'), 400, invalidMessageId);
      for (const text of ['   ', 'x'.repeat(2001), `a${TAB}b`, 42]) {
        expectReply(await editMessage(hugo, group.id, mine.id, text), 400, INVALID_MESSAGE);
      }
      const extra = await send(hugo, 'PATCH', `${messagesUrl(group.id)}/${mine.id}`, { text: 'x', replyToId: null });
      expectReply(extra, 400, INVALID_MESSAGE);
      // Parti, il ne touche plus à ses messages, qui restent aux autres.
      expectReply(await leave(hugo, group.id), 204);
      expectReply(await deleteMessage(hugo, group.id, mine.id), 404, GROUP_NOT_FOUND);
      expect(await seenBy(lea, group.id, mine.id)).toEqual(mine);
    });

    it('supprime pour tout le monde, sans trace, sans limite de temps et de façon idempotente', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const question = await write(lea, group.id, 'Qui vient ?');
      const answer = await replyTo(hugo, group.id, 'Moi', question.id);
      clockOffset = 5 * MINUTE;
      expectReply(await editMessage(hugo, group.id, answer.id, 'Moi, à 9 h'), 200);

      clockOffset = 48 * 60 * MINUTE;
      expectReply(await deleteMessage(hugo, group.id, answer.id), 204);
      expectReply(await deleteMessage(hugo, group.id, answer.id), 204);

      // Comme sur Instagram, le message disparaît : l'aperçu de la liste reprend le précédent.
      for (const member of [lea, hugo, zoe]) expect(await seenBy(member, group.id, answer.id)).toBeUndefined();
      expect((await summaryOf(zoe, group.id)).lastMessage).toEqual(question);
      // Texte et message cité effacés du stockage ; l'heure de modification reste.
      const stored = groupChats.storedMessages(group.id).find(({ id }) => id === answer.id);
      expect(stored).toMatchObject({ body: null, replyToId: null, editedAt: expect.any(Date), deletedAt: expect.any(Date) });

      expectReply(await editMessage(hugo, group.id, answer.id, 'Finalement non'), 409, MESSAGE_DELETED);
      // Le réessai de l'envoi supprimé n'est plus le même message.
      const submitted = stored?.clientMessageId ?? '';
      const retry = await send(hugo, 'POST', messagesUrl(group.id), {
        clientMessageId: submitted,
        text: 'Moi',
        replyToId: question.id,
      });
      expectReply(retry, 409, MESSAGE_CONFLICT);
    });

    it('pagine depuis un repère supprimé depuis son chargement', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const first = await write(lea, group.id, 'Premier');
      const second = await write(lea, group.id, 'Second');
      const newest = await readPage(hugo, group.id, '?limit=1');
      expect(newest.messages.map(({ id }) => id)).toEqual([second.id]);

      expectReply(await deleteMessage(lea, group.id, second.id), 204);
      const previous = await readPage(hugo, group.id, `?before=${second.id}&limit=1`);
      expect(previous.messages).toEqual([first]);
    });

    it('dédoublonne un réessai avec le même message cité, 409 pour une autre cible', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const question = await write(lea, group.id, 'Qui vient ?');
      const other = await write(zoe, group.id, 'Et à quelle heure ?');
      const submission = { clientMessageId: randomUUID(), text: 'Moi', replyToId: question.id };

      const sent = await Promise.all([
        send(hugo, 'POST', messagesUrl(group.id), submission),
        send(hugo, 'POST', messagesUrl(group.id), submission),
      ]);
      expectReply(sent[0], 201);
      expect(sent[1].body).toBe(sent[0].body);
      expectReply(await send(hugo, 'POST', messagesUrl(group.id), { ...submission, replyToId: other.id }), 409, MESSAGE_CONFLICT);
      const { replyToId: _ignored, ...withoutReply } = submission;
      expectReply(await send(hugo, 'POST', messagesUrl(group.id), withoutReply), 409, MESSAGE_CONFLICT);

      // Message cité supprimé depuis : le réessai renvoie quand même le message déjà enregistré.
      expectReply(await deleteMessage(lea, group.id, question.id), 204);
      const retried = await send(hugo, 'POST', messagesUrl(group.id), submission);
      expectReply(retried, 201);
      expect(retried.json<{ message: MessageBody }>().message.replyTo).toMatchObject({ state: 'deleted', text: null });
    });

    it('ne compte plus un message supprimé avant d’être lu', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const first = await write(lea, group.id, 'Premier');
      await write(lea, group.id, 'Second');
      expect(await unreadCounts(hugo)).toEqual({ unreadCount: 0, groupUnreadCount: 2 });

      expectReply(await deleteMessage(lea, group.id, first.id), 204);
      expect(await unreadCounts(hugo)).toEqual({ unreadCount: 0, groupUnreadCount: 1 });
      expect((await summaryOf(hugo, group.id)).unreadCount).toBe(1);
    });

    it('limite modifications et suppressions à 60 par minute et par joueur, chacune avec son compteur', async () => {
      const [lea, hugo, zoe] = [await newPlayer('Lea'), await newPlayer('Hugo'), await newPlayer('Zoe')];
      await befriend(lea, hugo, zoe);
      const group = await createGroup(lea, [hugo, zoe]);
      const mine = await write(lea, group.id, 'Salut');
      for (let attempt = 0; attempt < 60; attempt += 1) {
        expectReply(await editMessage(lea, group.id, mine.id, 'Salut'), 200);
      }
      expectReply(await editMessage(lea, group.id, mine.id, 'Salut'), 429);
      expectReply(await deleteMessage(lea, group.id, mine.id), 204);
      expectReply(await editMessage(hugo, group.id, mine.id, 'Salut'), 404, OWN_MESSAGE_NOT_FOUND);
    });
  });

  describe('réponses communes', () => {
    it('exige une session et pose no-store sur toutes les réponses, erreurs comprises', async () => {
      const groupId = randomUUID();
      const routes: [Method, string, object?][] = [
        ['GET', '/api/friends/mutual'],
        ['GET', '/api/group-chats'],
        ['POST', '/api/group-chats', { clientGroupId: groupId, name: 'Sortie', memberIds: [] }],
        ['GET', groupUrl(groupId)],
        ['PUT', `${groupUrl(groupId)}/name`, { name: 'Sortie' }],
        ['POST', `${groupUrl(groupId)}/members`, { playerIds: [randomUUID()] }],
        ['DELETE', `${groupUrl(groupId)}/members/me`],
        ['GET', messagesUrl(groupId)],
        ['POST', messagesUrl(groupId), { clientMessageId: randomUUID(), text: 'Salut' }],
        ['PUT', readStateUrl(groupId), { through: randomUUID() }],
        ['PATCH', `${messagesUrl(groupId)}/${randomUUID()}`, { text: 'Salut' }],
        ['DELETE', `${messagesUrl(groupId)}/${randomUUID()}`],
      ];
      for (const [method, url, payload] of routes) {
        expectReply(await send(null, method, url, payload), 401, UNAUTHENTICATED);
      }

      // Compte sanctionné : 403 d'authenticate, lui aussi non mis en cache.
      const banned = await newPlayer();
      sanction(banned, 'banni');
      for (const [method, url, payload] of routes) {
        const response = await send(banned, method, url, payload);
        expectReply(response, 403);
        expect(response.json()).toMatchObject({ code: 'ACCOUNT_BANNED' });
      }
    });

    it('refuse un corps de plus de 8 Kio, 16 Kio pour un message (413), et un JSON mal formé (400), avant la session', async () => {
      const lea = await newPlayer();
      const groupId = randomUUID();
      const big = 'x'.repeat(9 * 1024);
      const routes: [Method, string, object][] = [
        ['POST', '/api/group-chats', { clientGroupId: groupId, name: big, memberIds: [] }],
        ['PUT', `${groupUrl(groupId)}/name`, { name: big }],
        ['POST', `${groupUrl(groupId)}/members`, { playerIds: [big] }],
        ['DELETE', `${groupUrl(groupId)}/members/me`, { ignored: big }],
        ['PUT', readStateUrl(groupId), { through: big }],
        ['POST', messagesUrl(groupId), { clientMessageId: groupId, text: 'x'.repeat(17 * 1024) }],
      ];
      for (const [method, url, payload] of routes) {
        const response = await send(null, method, url, payload);
        expectReply(response, 413);
        expect(response.json()).toMatchObject({ code: 'FST_ERR_CTP_BODY_TOO_LARGE' });
      }
      // Sous 16 Kio, l'envoi d'un message passe la lecture du corps et s'arrête à la session.
      expectReply(
        await send(null, 'POST', messagesUrl(groupId), { clientMessageId: groupId, text: big }),
        401,
        UNAUTHENTICATED,
      );
      const malformed = await app.inject({
        method: 'POST',
        url: '/api/group-chats',
        headers: { ...lea.headers, 'content-type': 'application/json' },
        payload: '{"name": ',
      });
      expectReply(malformed, 400);
      expect(malformed.json()).toMatchObject({ code: 'FST_ERR_CTP_INVALID_JSON_BODY' });

      // Un petit corps envoyé au départ est ignoré.
      expectReply(await send(lea, 'DELETE', `${groupUrl(groupId)}/members/me`, { ignored: true }), 404, GROUP_NOT_FOUND);
    });

    it('limite le débit par joueur et par route, requêtes refusées comprises, avec un 429 non mis en cache', async () => {
      const [lea, hugo, zoe] = [await newPlayer(), await newPlayer(), await newPlayer()];
      await befriend(lea, hugo, zoe);
      await befriend(hugo, zoe);
      const group = await createGroup(hugo, [lea, zoe]);
      for (let attempt = 0; attempt < 10; attempt += 1) {
        expectReply(await send(lea, 'POST', '/api/group-chats', { name: '' }), 400, INVALID_CREATION);
      }
      const limited = await create(lea, [hugo, zoe]);
      expectReply(limited, 429);
      expect(limited.headers['retry-after']).toBeDefined();

      // Compteur propre à chaque joueur et à chaque route ; une requête sans session ne compte pas.
      expectReply(await send(null, 'POST', '/api/group-chats', {}), 401, UNAUTHENTICATED);
      expectReply(await create(zoe, [hugo, lea]), 201);
      expectReply(await rename(lea, group.id, 'Encore permis'), 204);

      for (let attempt = 0; attempt < 19; attempt += 1) {
        expectReply(await rename(lea, group.id, `Nom ${attempt}`), 204);
      }
      expectReply(await rename(lea, group.id, 'De trop'), 429);
      for (let attempt = 0; attempt < 30; attempt += 1) {
        expectReply(await addMembers(lea, group.id, [hugo]), 204);
      }
      expectReply(await addMembers(lea, group.id, [hugo]), 429);
      // Lectures et départ ne sont pas limités.
      for (let attempt = 0; attempt < 40; attempt += 1) await details(lea, group.id);
      expectReply(await leave(lea, group.id), 204);
    });
  });
});

describe('discussions de groupe : messages d’erreur du contrat', () => {
  /** Lignes « | statut | message | » de la table « Messages d’erreur » de docs/api-reference.md. */
  function contractErrorRows(): string[] {
    const contract = readFileSync('../../docs/api-reference.md', 'utf8').replace(/\r\n/g, '\n');
    const section = contract.slice(contract.indexOf('\n# Discussions de groupe'));
    const table = section.slice(section.indexOf('\n## Messages d’erreur'), section.indexOf('\n## Objets renvoyés'));

    return table
      .split('\n')
      .map((line) => /^\| (\d{3}) \| ([^|]+) \|/.exec(line))
      .filter((match): match is RegExpExecArray => match !== null)
      .map(([, status, message]) => `${status} ${message.trim()}`);
  }

  it('chaque refus de l’API figure dans la table, et chaque ligne de la table est un refus de l’API', () => {
    // Le mobile reconnaît les causes par le message exact (groupChatsDto.test.ts vérifie son côté).
    const apiRows = [
      `400 ${INVALID_GROUP_ID_MESSAGE}`,
      `400 ${INVALID_MESSAGE_ID}`,
      `400 ${INVALID_READ_MARK.error}`,
      ...Object.values(GROUP_CHAT_REFUSAL_REPLIES).map(({ status, error }) => `${status} ${error}`),
    ];
    const rows = contractErrorRows();

    expect(rows.length).toBeGreaterThan(0);
    expect([...new Set(apiRows)].sort()).toEqual([...new Set(rows)].sort());
  });
});
