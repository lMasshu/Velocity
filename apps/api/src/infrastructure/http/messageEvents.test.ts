import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageSignal } from '../../core/ports/messageEvents.js';
import { sanctionFor } from '../../test/accountSanctions.js';
import { buildTestApp } from '../../test/testApp.js';
import { InMemoryMessageEventBus } from '../events/inMemoryMessageEventBus.js';
import { InMemoryActivityRepository } from '../repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryModerationRepository } from '../repositories/inMemory/inMemoryModerationRepo.js';
import { InMemoryPlayerRepository } from '../repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemorySocialRepository } from '../repositories/inMemory/inMemorySocialRepo.js';
import { TYPING_RATE_LIMIT, type MessageStreamLimits } from './messageEventsRoutes.js';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface Member {
  playerId: string;
  username: string;
  headers: { authorization: string };
}

/** Bus en mémoire qui garde aussi chaque remise (joueur, signal), flux ouvert ou non. */
class RecordingBus extends InMemoryMessageEventBus {
  readonly deliveries: { playerId: string; signal: MessageSignal }[] = [];

  override publish(playerIds: readonly string[], signal: MessageSignal): void {
    for (const playerId of new Set(playerIds)) this.deliveries.push({ playerId, signal });
    super.publish(playerIds, signal);
  }
}

/** Laisse finir les publications lancées sans `await` par les routes (dépôts en mémoire). */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const notFoundPlayer = { error: 'Joueur introuvable.' };
const notMutual = { error: 'Il faut vous suivre mutuellement pour discuter.' };
const groupNotFound = { error: 'Discussion introuvable.' };

function expectStatus(response: LightMyRequestResponse, status: number, body?: object): void {
  expect(response.statusCode, response.body).toBe(status);
  if (status === 204) expect(response.body).toBe('');
  if (body !== undefined) expect(response.json()).toEqual(body);
}

describe('messagerie en temps réel : destinataires des signaux et « en train d’écrire »', () => {
  let app: FastifyInstance;
  let bus: RecordingBus;
  let players: InMemoryPlayerRepository;
  let social: InMemorySocialRepository;
  let moderation: InMemoryModerationRepository;
  let counter = 0;

  beforeEach(async () => {
    players = new InMemoryPlayerRepository();
    const activities = new InMemoryActivityRepository();
    social = new InMemorySocialRepository(players, activities);
    moderation = new InMemoryModerationRepository(players, social);
    bus = new RecordingBus();
    app = await buildTestApp({
      playerRepo: players,
      activityRepo: activities,
      socialRepo: social,
      moderationRepo: moderation,
      messageEventBus: bus,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  async function newPlayer(username: string): Promise<Member> {
    counter += 1;
    const player = await players.create({
      username,
      email: `temps-reel${counter}@example.com`,
      passwordHash: null,
      auth0Sub: null,
    });
    return {
      playerId: player.id,
      username,
      headers: { authorization: `Bearer ${app.jwt.sign({ sub: player.id })}` },
    };
  }

  async function befriend(player: Member, ...others: Member[]): Promise<void> {
    for (const other of others) {
      await social.follow(player.playerId, other.playerId);
      await social.follow(other.playerId, player.playerId);
    }
  }

  function send(member: Member, method: Method, url: string, payload?: object) {
    return app.inject({ method, url, headers: member.headers, payload });
  }

  /** Lance l'action et renvoie les remises qu'elle a provoquées : [pseudo, signal], triées. */
  async function signalsOf(
    members: Member[],
    action: () => Promise<LightMyRequestResponse>,
    status: number,
  ): Promise<[string, MessageSignal][]> {
    bus.deliveries.length = 0;
    const response = await action();
    expect(response.statusCode, response.body).toBe(status);
    await flush();
    const names = new Map(members.map((member) => [member.playerId, member.username]));
    return bus.deliveries
      .map(({ playerId, signal }): [string, MessageSignal] => [names.get(playerId) ?? playerId, signal])
      .sort(([a, x], [b, y]) => a.localeCompare(b) || JSON.stringify(x).localeCompare(JSON.stringify(y)));
  }

  describe('conversation 1 à 1', () => {
    let lea: Member;
    let hugo: Member;

    beforeEach(async () => {
      lea = await newPlayer('lea');
      hugo = await newPlayer('hugo');
      await befriend(lea, hugo);
    });

    const messagesUrl = (peer: Member) => `/api/friends/${peer.playerId}/messages`;

    async function sendMessage(author: Member, peer: Member, text = 'Salut'): Promise<string> {
      const response = await send(author, 'POST', messagesUrl(peer), { clientMessageId: randomUUID(), text });
      expectStatus(response, 201);
      return response.json<{ message: { id: string } }>().message.id;
    }

    it('signale un envoi, une modification et une suppression aux deux joueurs, chacun avec l’autre', async () => {
      const both: [string, MessageSignal][] = [
        ['hugo', { type: 'conversation', peerId: lea.playerId }],
        ['lea', { type: 'conversation', peerId: hugo.playerId }],
      ];
      const members = [lea, hugo];

      expect(
        await signalsOf(members, () => send(lea, 'POST', messagesUrl(hugo), { clientMessageId: randomUUID(), text: 'Salut' }), 201),
      ).toEqual(both);

      const messageId = await sendMessage(lea, hugo);
      expect(
        await signalsOf(members, () => send(lea, 'PATCH', `${messagesUrl(hugo)}/${messageId}`, { text: 'Salut !' }), 200),
      ).toEqual(both);
      expect(await signalsOf(members, () => send(lea, 'DELETE', `${messagesUrl(hugo)}/${messageId}`), 204)).toEqual(both);
    });

    it('ne signale rien quand l’écriture est refusée', async () => {
      const stranger = await newPlayer('inconnu');
      expect(
        await signalsOf(
          [lea, stranger],
          () => send(lea, 'POST', messagesUrl(stranger), { clientMessageId: randomUUID(), text: 'Salut' }),
          403,
        ),
      ).toEqual([]);
      expect(
        await signalsOf([lea, hugo], () => send(lea, 'PATCH', `${messagesUrl(hugo)}/${randomUUID()}`, { text: 'Hop' }), 404),
      ).toEqual([]);
    });

    it('signale une lecture au lecteur, et au pair seulement si le « Vu » est actif chez les deux', async () => {
      // Un nouveau message à chaque fois : une lecture qui ne marque rien ne signale rien.
      const readNew = async () => {
        const messageId = await sendMessage(lea, hugo);
        return signalsOf([lea, hugo], () => send(hugo, 'PUT', `${messagesUrl(lea)}/read-state`, { through: messageId }), 204);
      };
      const toReader: [string, MessageSignal] = ['hugo', { type: 'conversation', peerId: lea.playerId }];
      const toPeer: [string, MessageSignal] = ['lea', { type: 'conversation', peerId: hugo.playerId }];

      expect(await readNew()).toEqual([toReader, toPeer]);

      await players.updateReadReceipts(lea.playerId, false);
      expect(await readNew()).toEqual([toReader]);

      await players.updateReadReceipts(lea.playerId, true);
      await players.updateReadReceipts(hugo.playerId, false);
      expect(await readNew()).toEqual([toReader]);
    });

    it('ne signale rien quand la lecture ne marque aucun message', async () => {
      const received = await sendMessage(lea, hugo);
      const read = (through: string) => () => send(hugo, 'PUT', `${messagesUrl(lea)}/read-state`, { through });
      expect(await signalsOf([lea, hugo], read(received), 204)).toHaveLength(2);

      // Conversation rouverte sans nouveau message : le pair ne doit pas l'apprendre.
      expect(await signalsOf([lea, hugo], read(received), 204)).toEqual([]);

      // Repère sur son propre message, juste après un envoi : rien de reçu à marquer.
      const own = await sendMessage(hugo, lea);
      expect(await signalsOf([lea, hugo], read(own), 204)).toEqual([]);
    });

    it('« en train d’écrire » : 204 et un signal au pair seul, rien n’est stocké', async () => {
      const response = await send(lea, 'POST', `/api/friends/${hugo.playerId}/typing`);
      expectStatus(response, 204);
      expect(response.headers['cache-control']).toBe('no-store');
      await flush();
      expect(bus.deliveries).toEqual([{ playerId: hugo.playerId, signal: { type: 'typing', peerId: lea.playerId } }]);

      const page = await send(hugo, 'GET', messagesUrl(lea));
      expect(page.json()).toEqual({ messages: [], nextCursor: null });
    });

    it('« en train d’écrire » suit le « Vu » : 204 sans signal si l’un des deux l’a coupé', async () => {
      const typing = () => send(lea, 'POST', `/api/friends/${hugo.playerId}/typing`);

      await players.updateReadReceipts(lea.playerId, false);
      expectStatus(await typing(), 204);
      await flush();
      expect(bus.deliveries).toEqual([]);

      await players.updateReadReceipts(lea.playerId, true);
      await players.updateReadReceipts(hugo.playerId, false);
      expectStatus(await typing(), 204);
      await flush();
      expect(bus.deliveries).toEqual([]);

      await players.updateReadReceipts(hugo.playerId, true);
      expectStatus(await typing(), 204);
      await flush();
      expect(bus.deliveries).toEqual([{ playerId: hugo.playerId, signal: { type: 'typing', peerId: lea.playerId } }]);
    });

    it('« en train d’écrire » : 400 pour soi-même, 403 sans suivi réciproque, 404 bloqué ou sanctionné', async () => {
      const typing = (author: Member, peerId: string) => send(author, 'POST', `/api/friends/${peerId}/typing`);

      expectStatus(await typing(lea, lea.playerId), 400);
      expectStatus(await typing(lea, 'pas-un-uuid'), 400);
      expectStatus(await typing(lea, randomUUID()), 404, notFoundPlayer);

      const follower = await newPlayer('abonne');
      await social.follow(follower.playerId, lea.playerId);
      expectStatus(await typing(follower, lea.playerId), 403, notMutual);

      const sanctioned = await newPlayer('sanctionne');
      await befriend(lea, sanctioned);
      const { status, suspendedUntil } = sanctionFor('banni');
      players.setModerationStatus(sanctioned.playerId, status, suspendedUntil);
      expectStatus(await typing(lea, sanctioned.playerId), 404, notFoundPlayer);

      await moderation.block(hugo.playerId, lea.playerId);
      expectStatus(await typing(lea, hugo.playerId), 404, notFoundPlayer);

      await flush();
      expect(bus.deliveries).toEqual([]);
    });

    it(`« en train d’écrire » : ${TYPING_RATE_LIMIT} par minute et par joueur, puis 429`, async () => {
      for (let index = 0; index < TYPING_RATE_LIMIT; index += 1) {
        expectStatus(await send(lea, 'POST', `/api/friends/${hugo.playerId}/typing`), 204);
      }
      expect((await send(lea, 'POST', `/api/friends/${hugo.playerId}/typing`)).statusCode).toBe(429);
      // Compteur par joueur : l'autre n'est pas touché.
      expectStatus(await send(hugo, 'POST', `/api/friends/${lea.playerId}/typing`), 204);
    });
  });

  describe('discussions de groupe', () => {
    let lea: Member;
    let hugo: Member;
    let blocker: Member;
    let sanctioned: Member;
    let newcomer: Member;
    let stranger: Member;
    let everyone: Member[];
    let groupId: string;

    const groupUrl = (id: string) => `/api/group-chats/${id}`;

    beforeEach(async () => {
      lea = await newPlayer('lea');
      hugo = await newPlayer('hugo');
      blocker = await newPlayer('bloqueur');
      sanctioned = await newPlayer('sanctionne');
      newcomer = await newPlayer('nouveau');
      stranger = await newPlayer('inconnu');
      everyone = [lea, hugo, blocker, sanctioned, newcomer, stranger];
      await befriend(lea, hugo, blocker, sanctioned, newcomer);

      const created = await signalsOf(
        everyone,
        () =>
          send(lea, 'POST', '/api/group-chats', {
            clientGroupId: randomUUID(),
            name: 'Sortie du dimanche',
            memberIds: [hugo, blocker, sanctioned].map(({ playerId }) => playerId),
          }),
        201,
      );
      // Création : `groups` à chaque membre, créateur compris.
      expect(created).toEqual([
        ['bloqueur', { type: 'groups' }],
        ['hugo', { type: 'groups' }],
        ['lea', { type: 'groups' }],
        ['sanctionne', { type: 'groups' }],
      ]);
      const [group] = (await send(lea, 'GET', '/api/group-chats')).json<{ groups: { id: string }[] }>().groups;
      groupId = group.id;

      // Le bloqueur bloque Léa sans quitter le groupe ; l'autre membre est banni.
      await moderation.block(blocker.playerId, lea.playerId);
      const { status, suspendedUntil } = sanctionFor('banni');
      players.setModerationStatus(sanctioned.playerId, status, suspendedUntil);
    });

    const group = (): MessageSignal => ({ type: 'group', groupId });

    async function sendGroupMessage(author: Member): Promise<string> {
      const response = await send(author, 'POST', `${groupUrl(groupId)}/messages`, {
        clientMessageId: randomUUID(),
        text: 'On part à 9 h',
      });
      expectStatus(response, 201);
      return response.json<{ message: { id: string } }>().message.id;
    }

    it('signale un message aux membres qui voient l’auteur, ni bloqué dans un sens ou l’autre, ni sanctionné', async () => {
      const post = (author: Member) => () =>
        send(author, 'POST', `${groupUrl(groupId)}/messages`, { clientMessageId: randomUUID(), text: 'Salut' });

      expect(await signalsOf(everyone, post(lea), 201)).toEqual([
        ['hugo', group()],
        ['lea', group()],
      ]);
      // Hugo n'est bloqué par personne : le bloqueur le voit.
      expect(await signalsOf(everyone, post(hugo), 201)).toEqual([
        ['bloqueur', group()],
        ['hugo', group()],
        ['lea', group()],
      ]);
    });

    it('signale modification, suppression et renommage avec les mêmes destinataires', async () => {
      const messageId = await sendGroupMessage(lea);
      const toLeaSide: [string, MessageSignal][] = [
        ['hugo', group()],
        ['lea', group()],
      ];

      expect(
        await signalsOf(everyone, () => send(lea, 'PATCH', `${groupUrl(groupId)}/messages/${messageId}`, { text: 'À 10 h' }), 200),
      ).toEqual(toLeaSide);
      expect(
        await signalsOf(everyone, () => send(lea, 'DELETE', `${groupUrl(groupId)}/messages/${messageId}`), 204),
      ).toEqual(toLeaSide);
      expect(
        await signalsOf(everyone, () => send(hugo, 'PUT', `${groupUrl(groupId)}/name`, { name: 'Trail du dimanche' }), 204),
      ).toEqual([
        ['bloqueur', group()],
        ['hugo', group()],
        ['lea', group()],
      ]);
    });

    it('signale une lecture au lecteur seul (pas de « Vu » en groupe)', async () => {
      const messageId = await sendGroupMessage(lea);
      expect(
        await signalsOf(everyone, () => send(hugo, 'PUT', `${groupUrl(groupId)}/read-state`, { through: messageId }), 204),
      ).toEqual([['hugo', group()]]);
    });

    it('signale un ajout aux membres qui voient l’auteur, et `groups` au joueur ajouté', async () => {
      expect(
        await signalsOf(
          everyone,
          () => send(lea, 'POST', `${groupUrl(groupId)}/members`, { playerIds: [newcomer.playerId] }),
          204,
        ),
      ).toEqual([
        ['hugo', group()],
        ['lea', group()],
        ['nouveau', group()],
        ['nouveau', { type: 'groups' }],
      ]);
    });

    it('signale un départ : `groups` au partant, `group` aux membres restants qui le voient', async () => {
      expect(await signalsOf(everyone, () => send(hugo, 'DELETE', `${groupUrl(groupId)}/members/me`), 204)).toEqual([
        ['bloqueur', group()],
        ['hugo', { type: 'groups' }],
        ['lea', group()],
      ]);
    });

    it('signale la suppression d’un groupe avec son dernier membre au seul partant', async () => {
      await befriend(hugo, newcomer, blocker);
      const created = await send(hugo, 'POST', '/api/group-chats', {
        clientGroupId: randomUUID(),
        memberIds: [newcomer.playerId, blocker.playerId],
      });
      expectStatus(created, 201);
      const smallGroupId = created.json<{ group: { id: string } }>().group.id;
      expectStatus(await send(newcomer, 'DELETE', `${groupUrl(smallGroupId)}/members/me`), 204);
      expectStatus(await send(blocker, 'DELETE', `${groupUrl(smallGroupId)}/members/me`), 204);

      expect(await signalsOf(everyone, () => send(hugo, 'DELETE', `${groupUrl(smallGroupId)}/members/me`), 204)).toEqual([
        ['hugo', { type: 'groups' }],
      ]);
    });

    it('« en train d’écrire » : 204 et un signal aux autres membres qui voient l’auteur', async () => {
      bus.deliveries.length = 0;
      const response = await send(lea, 'POST', `${groupUrl(groupId)}/typing`);
      expectStatus(response, 204);
      expect(response.headers['cache-control']).toBe('no-store');
      await flush();
      expect(bus.deliveries).toEqual([
        { playerId: hugo.playerId, signal: { type: 'typing', groupId, playerId: lea.playerId } },
      ]);
    });

    it('« en train d’écrire » suit le « Vu » : ni vers un membre qui l’a coupé, ni de l’auteur qui l’a coupé', async () => {
      expectStatus(await send(lea, 'POST', `${groupUrl(groupId)}/members`, { playerIds: [newcomer.playerId] }), 204);
      await players.updateReadReceipts(newcomer.playerId, false);
      const typing = (author: Member) => send(author, 'POST', `${groupUrl(groupId)}/typing`);

      bus.deliveries.length = 0;
      expectStatus(await typing(lea), 204);
      await flush();
      expect(bus.deliveries).toEqual([
        { playerId: hugo.playerId, signal: { type: 'typing', groupId, playerId: lea.playerId } },
      ]);

      // L'auteur qui a coupé son « Vu » écrit sans que personne ne le voie : 204 quand même.
      bus.deliveries.length = 0;
      expectStatus(await typing(newcomer), 204);
      await players.updateReadReceipts(lea.playerId, false);
      expectStatus(await typing(lea), 204);
      await flush();
      expect(bus.deliveries).toEqual([]);
    });

    it('« en train d’écrire » : 400 identifiant invalide, 404 hors du groupe ou groupe inconnu', async () => {
      expectStatus(await send(lea, 'POST', `${groupUrl('pas-un-uuid')}/typing`), 400, {
        error: 'Identifiant de discussion invalide.',
      });
      expectStatus(await send(stranger, 'POST', `${groupUrl(groupId)}/typing`), 404, groupNotFound);
      expectStatus(await send(lea, 'POST', `${groupUrl(randomUUID())}/typing`), 404, groupNotFound);

      expectStatus(await send(hugo, 'DELETE', `${groupUrl(groupId)}/members/me`), 204);
      bus.deliveries.length = 0;
      expectStatus(await send(hugo, 'POST', `${groupUrl(groupId)}/typing`), 404, groupNotFound);
      await flush();
      expect(bus.deliveries).toEqual([]);
    });

    it(`« en train d’écrire » : ${TYPING_RATE_LIMIT} par minute et par joueur, puis 429`, async () => {
      for (let index = 0; index < TYPING_RATE_LIMIT; index += 1) {
        expectStatus(await send(lea, 'POST', `${groupUrl(groupId)}/typing`), 204);
      }
      const limited = await send(lea, 'POST', `${groupUrl(groupId)}/typing`);
      expect(limited.statusCode).toBe(429);
      expect(limited.headers['cache-control']).toBe('no-store');
      expectStatus(await send(hugo, 'POST', `${groupUrl(groupId)}/typing`), 204);
    });
  });
});

describe('flux SSE GET /api/messages/events', () => {
  const controllers: AbortController[] = [];
  let app: FastifyInstance | null = null;

  afterEach(async () => {
    for (const controller of controllers.splice(0)) controller.abort();
    await app?.close();
    app = null;
  });

  async function listen(bus: InMemoryMessageEventBus, limits?: MessageStreamLimits) {
    const players = new InMemoryPlayerRepository();
    const activities = new InMemoryActivityRepository();
    const social = new InMemorySocialRepository(players, activities);
    app = await buildTestApp({
      playerRepo: players,
      activityRepo: activities,
      socialRepo: social,
      messageEventBus: bus,
      ...(limits ? { messageStreamLimits: limits } : {}),
    });
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    const server = app;
    const member = async (username: string) => {
      const player = await players.create({ username, email: `${username}@example.com`, passwordHash: null, auth0Sub: null });
      return { playerId: player.id, headers: { authorization: `Bearer ${server.jwt.sign({ sub: player.id })}` } };
    };
    const open = (headers: Record<string, string>) => {
      const controller = new AbortController();
      controllers.push(controller);
      return { controller, response: fetch(`${url}/api/messages/events`, { headers, signal: controller.signal }) };
    };
    return { server, players, social, member, open };
  }

  function readerOf(stream: Response): ReadableStreamDefaultReader<string> {
    if (!stream.body) throw new Error('Flux sans corps');
    return stream.body.pipeThrough(new TextDecoderStream()).getReader();
  }

  /** Lit le flux jusqu'à trouver `expected`, en 3 s au plus. */
  async function readUntil(reader: ReadableStreamDefaultReader<string>, expected: string): Promise<string> {
    let text = '';
    const deadline = Date.now() + 3000;
    while (!text.includes(expected)) {
      if (Date.now() > deadline) throw new Error(`« ${expected} » absent du flux : ${text}`);
      const { value, done } = await reader.read();
      if (done) throw new Error(`Flux fermé avant « ${expected} » : ${text}`);
      text += value;
    }
    return text;
  }

  it('ouvre un flux authentifié, envoie le commentaire d’ouverture puis les signaux du joueur', async () => {
    const bus = new InMemoryMessageEventBus();
    const { server, social, member, open } = await listen(bus);
    const lea = await member('lea');
    const hugo = await member('hugo');
    await social.follow(lea.playerId, hugo.playerId);
    await social.follow(hugo.playerId, lea.playerId);

    expect((await server.inject('/api/messages/events')).statusCode).toBe(401);

    const stream = await open(lea.headers).response;
    expect(stream.status).toBe(200);
    expect(stream.headers.get('content-type')).toBe('text/event-stream');
    expect(stream.headers.get('cache-control')).toBe('no-cache');
    expect(stream.headers.get('x-accel-buffering')).toBe('no');
    const reader = readerOf(stream);
    expect(await readUntil(reader, ': connecté\n\n')).toBe(': connecté\n\n');
    await vi.waitFor(() => expect(bus.subscriberCount(lea.playerId)).toBe(1));

    const sent = await server.inject({
      method: 'POST',
      url: `/api/friends/${lea.playerId}/messages`,
      headers: hugo.headers,
      payload: { clientMessageId: randomUUID(), text: 'Prête pour demain ?' },
    });
    expect(sent.statusCode).toBe(201);
    const line = `data: {"type":"conversation","peerId":"${hugo.playerId}"}\n\n`;
    expect(await readUntil(reader, line)).toBe(line);

    // Un signal de groupe porte ses deux identifiants, dans l'ordre du contrat.
    const groupId = randomUUID();
    bus.publish([lea.playerId], { type: 'typing', groupId, playerId: hugo.playerId });
    const typing = `data: {"type":"typing","groupId":"${groupId}","playerId":"${hugo.playerId}"}\n\n`;
    expect(await readUntil(reader, typing)).toBe(typing);
  });

  it('limite à 3 flux par joueur (429) puis libère la place à la fermeture d’un flux', async () => {
    const bus = new InMemoryMessageEventBus();
    const { member, open } = await listen(bus);
    const lea = await member('lea');

    const streams = [open(lea.headers), open(lea.headers), open(lea.headers)];
    expect((await Promise.all(streams.map(({ response }) => response))).map(({ status }) => status)).toEqual([200, 200, 200]);
    await vi.waitFor(() => expect(bus.subscriberCount(lea.playerId)).toBe(3));

    const limited = await open(lea.headers).response;
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: 'Trop de flux de messagerie ouverts pour ce compte.' });

    streams[0].controller.abort();
    await vi.waitFor(() => expect(bus.subscriberCount(lea.playerId)).toBe(2));
    expect((await open(lea.headers).response).status).toBe(200);
  });

  it('refuse un flux au-delà du total de l’instance (503 avec Retry-After)', async () => {
    const bus = new InMemoryMessageEventBus();
    const { member, open } = await listen(bus, { perPlayer: 3, total: 1 });
    const lea = await member('lea');
    const hugo = await member('hugo');

    expect((await open(lea.headers).response).status).toBe(200);
    const refused = await open(hugo.headers).response;
    expect(refused.status).toBe(503);
    expect(refused.headers.get('retry-after')).toBe('10');
    expect(await refused.json()).toEqual({ error: 'Messagerie en direct temporairement indisponible.' });
  });

  it('termine chaque flux à l’échéance par `: renouvellement`, puis revérifie les droits à la reconnexion', async () => {
    const bus = new InMemoryMessageEventBus();
    const { players, member, open } = await listen(bus, { perPlayer: 3, total: 512, maxDurationMs: 200 });
    const lea = await member('lea');
    const stream = await open(lea.headers).response;
    expect(stream.status).toBe(200);
    const reader = readerOf(stream);
    await readUntil(reader, ': connecté');
    await vi.waitFor(() => expect(bus.subscriberCount(lea.playerId)).toBe(1));

    const ending = await readUntil(reader, ': renouvellement\n\n');
    expect(ending.endsWith(': renouvellement\n\n')).toBe(true);
    // Fin de réponse normale, sans erreur de lecture, et flux désabonné.
    let done = false;
    while (!done) ({ done } = await reader.read());
    expect(bus.subscriberCount(lea.playerId)).toBe(0);

    // Compte sanctionné entre-temps : la reconnexion repasse par `authenticate` et est refusée.
    const { status, suspendedUntil } = sanctionFor('banni');
    players.setModerationStatus(lea.playerId, status, suspendedUntil);
    expect((await open(lea.headers).response).status).toBe(403);
  });

  it('ferme les flux et les désabonne à l’arrêt de l’application', async () => {
    const bus = new InMemoryMessageEventBus();
    const { server, member, open } = await listen(bus);
    const lea = await member('lea');
    const stream = await open(lea.headers).response;
    const reader = readerOf(stream);
    await readUntil(reader, ': connecté');

    await server.close();
    app = null;

    expect(bus.subscriberCount(lea.playerId)).toBe(0);
    let done = false;
    while (!done) ({ done } = await reader.read());
  });
});
