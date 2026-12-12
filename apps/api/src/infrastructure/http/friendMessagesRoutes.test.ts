import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountsBySanction,
  HIDDEN_SANCTIONS,
  SANCTION_KEYS,
  sanctionFor,
  type SanctionKey,
} from '../../test/accountSanctions.js';
import { buildTestApp, registerPlayer, type TestSession } from '../../test/testApp.js';
import type { CoordinatePair } from '../../core/entities/activity.js';
import fixture from '../../core/services/__fixtures__/activity-series.json' with { type: 'json' };
import { distanceMeters } from '../../core/services/homeZone.js';
import { seriesFixtureRecording } from '../../test/recordingFixture.js';
import { InMemoryActivityRepository } from '../repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryModerationRepository } from '../repositories/inMemory/inMemoryModerationRepo.js';
import { InMemoryPlayerRepository } from '../repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemorySocialRepository } from '../repositories/inMemory/inMemorySocialRepo.js';

const profileUrl = (session: TestSession) => `/api/friends/${session.playerId}`;
const messagesUrl = (session: TestSession) => `${profileUrl(session)}/messages`;

describe('conversations privées entre joueurs', () => {
  let app: FastifyInstance;
  let alice: TestSession;
  let bob: TestSession;
  let camille: TestSession;

  beforeEach(async () => {
    app = await buildTestApp();
    [alice, bob, camille] = await Promise.all([
      registerPlayer(app),
      registerPlayer(app),
      registerPlayer(app),
    ]);
  });

  afterEach(async () => {
    await app.close();
  });

  async function follow(from: TestSession, to: TestSession): Promise<void> {
    const response = await app.inject({ method: 'PUT', url: profileUrl(to), headers: from.headers });
    expect(response.statusCode).toBe(204);
  }

  function send(from: TestSession, to: TestSession, text: string, clientMessageId = randomUUID()) {
    return app.inject({
      method: 'POST', url: messagesUrl(to), headers: from.headers, payload: { text, clientMessageId },
    });
  }

  it('affiche le profil public et exige un suivi réciproque pour ouvrir une conversation', async () => {
    expect((await app.inject({ url: profileUrl(bob) })).statusCode).toBe(401);
    expect((await app.inject({ url: messagesUrl(bob) })).statusCode).toBe(401);
    await follow(alice, bob);

    const profile = await app.inject({ url: profileUrl(bob), headers: alice.headers });
    expect(profile.json()).toMatchObject({ player: { id: bob.playerId }, following: true, followsMe: false });
    expect(profile.json().player).not.toHaveProperty('email');
    expect((await app.inject({ url: messagesUrl(bob), headers: alice.headers })).statusCode).toBe(403);
    expect((await send(alice, bob, 'Bonjour')).statusCode).toBe(403);

    await follow(bob, alice);
    const empty = await app.inject({ url: messagesUrl(bob), headers: alice.headers });
    expect(empty.statusCode).toBe(200);
    expect(empty.headers['cache-control']).toBe('no-store');
    expect(empty.json()).toEqual({ messages: [], nextCursor: null });
  });

  it('détaille le profil et limite ses statistiques récentes aux joueurs qui le suivent', async () => {
    const dayMs = 24 * 60 * 60 * 1000;
    for (const daysAgo of [2, 31]) {
      const start = Date.now() - daysAgo * dayMs;
      const activity = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers: bob.headers,
        payload: {
          activityType: 'run',
          startedAt: new Date(start).toISOString(),
          endedAt: new Date(start + 1_800_000).toISOString(),
          durationSeconds: 1800,
          distanceMeters: 4500,
        },
      });
      expect(activity.statusCode).toBe(201);
    }
    await follow(bob, camille);
    const profile = (viewer: TestSession) => app.inject({ url: profileUrl(bob), headers: viewer.headers });

    const before = (await profile(alice)).json();
    expect(before).toMatchObject({ followerCount: 0, followingCount: 1, activitySummary: null });

    await follow(alice, bob);
    const details = (await profile(alice)).json();
    expect(details).toMatchObject({
      followerCount: 1,
      followingCount: 1,
      activitySummary: { activityCount: 1, distanceMeters: 4500, durationSeconds: 1800 },
    });
    expect(details.player).not.toHaveProperty('email');
    expect(Object.keys(details.activitySummary).sort()).toEqual(['activityCount', 'distanceMeters', 'durationSeconds']);
    expect((await profile(camille)).json().activitySummary).toBeNull();

    await app.inject({ method: 'DELETE', url: profileUrl(bob), headers: alice.headers });
    expect((await profile(alice)).json()).toMatchObject({ followerCount: 0, activitySummary: null });
  });

  it('compte privé : seulement l’en-tête hors amis, le profil complet pour ses amis', async () => {
    const setVisibility = (session: TestSession, accountVisibility: unknown) =>
      app.inject({
        method: 'PUT',
        url: '/api/players/me/visibility',
        headers: session.headers,
        payload: { accountVisibility },
      });
    const profile = (viewer: TestSession) =>
      app.inject({ method: 'GET', url: profileUrl(alice), headers: viewer.headers });

    const updated = await setVisibility(alice, 'private');
    expect(updated.statusCode).toBe(200);
    expect(updated.json().accountVisibility).toBe('private');
    expect((await setVisibility(alice, 'secret')).statusCode).toBe(400);

    // Inconnu : en-tête seulement, et l'état de suivi pour pouvoir s'abonner.
    const stranger = (await profile(bob)).json();
    expect(stranger).toMatchObject({
      player: { id: alice.playerId, accountVisibility: 'private' },
      following: false,
      followsMe: false,
      restricted: true,
    });
    expect(stranger).not.toHaveProperty('followerCount');
    expect(stranger).not.toHaveProperty('followingCount');
    expect(stranger).not.toHaveProperty('activitySummary');

    // Abonné sans être suivi en retour : toujours restreint.
    await follow(bob, alice);
    expect((await profile(bob)).json()).toMatchObject({ following: true, restricted: true });

    // Amis (suivi réciproque) : tout le profil.
    await follow(camille, alice);
    await follow(alice, camille);
    const friend = (await profile(camille)).json();
    expect(friend).toMatchObject({ restricted: false, followerCount: 2, followingCount: 1 });
    expect(friend.activitySummary).not.toBeNull();

    // De retour en public : tout le monde voit tout.
    await setVisibility(alice, 'public');
    expect((await profile(bob)).json()).toMatchObject({ restricted: false, followerCount: 2 });
  });

  it('échange les messages dans l’ordre et isole les conversations entre paires de joueurs', async () => {
    await follow(alice, bob);
    await follow(bob, alice);
    const first = await send(alice, bob, '  Rendez-vous au parc  ');
    const second = await send(bob, alice, 'À samedi !');
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(first.json().message).toMatchObject({ senderId: alice.playerId, text: 'Rendez-vous au parc' });

    // Chacun lit l'état « Vu » de ses seuls messages, encore non lus.
    const fromAlice = { ...first.json().message, seen: false };
    const fromBob = { ...second.json().message, seen: false };
    expect((await app.inject({ url: messagesUrl(bob), headers: alice.headers })).json().messages).toEqual([
      fromAlice,
      second.json().message,
    ]);
    expect((await app.inject({ url: messagesUrl(alice), headers: bob.headers })).json().messages).toEqual([
      first.json().message,
      fromBob,
    ]);

    const newest = await app.inject({ url: `${messagesUrl(bob)}?limit=1`, headers: alice.headers });
    expect(newest.json()).toEqual({
      messages: [second.json().message], nextCursor: second.json().message.id,
    });
    const previous = await app.inject({
      url: `${messagesUrl(bob)}?before=${newest.json().nextCursor}`, headers: alice.headers,
    });
    expect(previous.json()).toEqual({ messages: [fromAlice], nextCursor: null });

    expect((await app.inject({ url: messagesUrl(bob), headers: camille.headers })).statusCode).toBe(403);
    expect((await send(camille, bob, 'Accès refusé')).statusCode).toBe(403);
    await follow(camille, bob);
    await follow(bob, camille);
    const unrelated = await app.inject({
      url: `${messagesUrl(bob)}?before=${second.json().message.id}`,
      headers: camille.headers,
    });
    expect(unrelated.json()).toEqual({ messages: [], nextCursor: null });
    expect((await send(camille, bob, 'Une autre conversation')).statusCode).toBe(201);
    const original = await app.inject({ url: messagesUrl(bob), headers: alice.headers });
    expect(original.json().messages).toEqual([fromAlice, second.json().message]);
  });

  it('dit à l’expéditeur seul que son message est lu (« Vu »), sans l’heure de lecture', async () => {
    await follow(alice, bob);
    await follow(bob, alice);
    const sent = (await send(alice, bob, 'Tu viens samedi ?')).json().message;
    const list = async (viewer: TestSession, peer: TestSession) =>
      (await app.inject({ url: messagesUrl(peer), headers: viewer.headers })).json().messages;

    expect(await list(alice, bob)).toEqual([{ ...sent, seen: false }]);
    expect((await list(bob, alice))[0]).not.toHaveProperty('seen');

    const read = await app.inject({
      method: 'PUT', url: `${messagesUrl(alice)}/read-state`, headers: bob.headers, payload: { through: sent.id },
    });
    expect(read.statusCode).toBe(204);
    expect(await list(alice, bob)).toEqual([{ ...sent, seen: true }]);
    expect((await list(bob, alice))[0]).not.toHaveProperty('seen');
    expect(Object.keys((await list(alice, bob))[0]).sort()).toEqual([
      'createdAt', 'deleted', 'editedAt', 'id', 'replyTo', 'seen', 'senderId', 'text',
    ]);
  });

  it('règle le « Vu » : réciproque, sans rattrapage des lectures faites pendant qu’il était coupé', async () => {
    await follow(alice, bob);
    await follow(bob, alice);
    const list = async (viewer: TestSession, peer: TestSession) =>
      (await app.inject({ url: messagesUrl(peer), headers: viewer.headers })).json().messages;
    const readThrough = async (reader: TestSession, peer: TestSession, messageId: string) => {
      const response = await app.inject({
        method: 'PUT', url: `${messagesUrl(peer)}/read-state`, headers: reader.headers, payload: { through: messageId },
      });
      expect(response.statusCode).toBe(204);
    };
    const setReadReceipts = (session: TestSession, readReceipts: unknown) =>
      app.inject({ method: 'PUT', url: '/api/players/me/read-receipts', headers: session.headers, payload: { readReceipts } });
    const unreadCount = async (session: TestSession) =>
      (await app.inject({ url: '/api/messages/unread-count', headers: session.headers })).json().unreadCount;

    // Actif par défaut, et lisible dans le seul profil du joueur connecté.
    const me = await app.inject({ url: '/api/players/me', headers: bob.headers });
    expect(me.json().readReceipts).toBe(true);
    expect((await app.inject({ url: profileUrl(bob), headers: alice.headers })).json().player)
      .not.toHaveProperty('readReceipts');
    expect((await setReadReceipts(bob, 'non')).statusCode).toBe(400);
    expect((await app.inject({
      method: 'PUT', url: '/api/players/me/read-receipts', payload: { readReceipts: false },
    })).statusCode).toBe(401);

    // Bob coupe le « Vu » puis lit : la lecture compte pour lui, sans « Vu » pour Alice.
    const turnedOff = await setReadReceipts(bob, false);
    expect(turnedOff.statusCode).toBe(200);
    expect(turnedOff.json().readReceipts).toBe(false);
    const first = (await send(alice, bob, 'Tu viens samedi ?')).json().message;
    expect(await unreadCount(bob)).toBe(1);
    await readThrough(bob, alice, first.id);
    expect(await unreadCount(bob)).toBe(0);
    expect((await list(alice, bob))[0]).not.toHaveProperty('seen');

    // Réciproque : Bob ne voit pas non plus le « Vu » d'Alice.
    const reply = (await send(bob, alice, 'Oui')).json().message;
    await readThrough(alice, bob, reply.id);
    expect((await list(bob, alice)).find((message: { id: string }) => message.id === reply.id))
      .not.toHaveProperty('seen');

    // Rallumé, le « Vu » revient pour les lectures suivantes, jamais pour celle faite coupé.
    expect((await setReadReceipts(bob, true)).json().readReceipts).toBe(true);
    const second = (await send(alice, bob, 'À 9 h ?')).json().message;
    const seenOf = async (messageId: string) =>
      (await list(alice, bob)).find((message: { id: string }) => message.id === messageId).seen;
    expect(await seenOf(first.id)).toBe(false);
    expect(await seenOf(second.id)).toBe(false);
    await readThrough(bob, alice, second.id);
    expect(await seenOf(first.id)).toBe(false);
    expect(await seenOf(second.id)).toBe(true);
    // Côté expéditeur non plus : Alice a lu la réponse pendant que Bob avait coupé. Sinon,
    // un va-et-vient du réglage cacherait ses lectures tout en révélant celles des autres.
    expect((await list(bob, alice)).find((message: { id: string }) => message.id === reply.id).seen).toBe(false);

    // Alice coupe à son tour : plus aucun « Vu », dans un sens comme dans l'autre.
    expect((await setReadReceipts(alice, false)).statusCode).toBe(200);
    for (const message of [...await list(alice, bob), ...await list(bob, alice)]) {
      expect(message).not.toHaveProperty('seen');
    }
  });

  it('refuse les messages vides et dédoublonne un envoi réessayé', async () => {
    await follow(alice, bob);
    await follow(bob, alice);
    expect((await send(alice, bob, ' \t\n')).statusCode).toBe(400);
    expect((await send(alice, bob, 'x'.repeat(2001))).statusCode).toBe(400);

    const key = randomUUID();
    const submitted = await Promise.all([send(alice, bob, 'Salut', key), send(alice, bob, 'Salut', key)]);
    expect(submitted.map((response) => response.statusCode)).toEqual([201, 201]);
    expect(submitted[0].json()).toEqual(submitted[1].json());
    expect((await send(alice, bob, 'Autre texte', key)).statusCode).toBe(409);
    const history = await app.inject({ url: messagesUrl(bob), headers: alice.headers });
    expect(history.json().messages).toHaveLength(1);

    await app.inject({ method: 'DELETE', url: profileUrl(bob), headers: alice.headers });
    const denied = await app.inject({ url: messagesUrl(alice), headers: bob.headers });
    expect(denied.statusCode).toBe(403);
    expect((await send(bob, alice, 'Au revoir')).statusCode).toBe(403);

    await follow(alice, bob);
    // Vue de Bob : le même message, sans l'état « Vu » réservé à son expéditrice.
    const reopened = await app.inject({ url: messagesUrl(alice), headers: bob.headers });
    expect(reopened.json().messages).toEqual(
      history.json().messages.map((message: object) => ({ ...message, seen: undefined })),
    );
    expect(reopened.json().messages[0]).not.toHaveProperty('seen');
  });

  it('compte les messages reçus et marque la lecture jusqu’au message affiché', async () => {
    await follow(alice, bob);
    await follow(bob, alice);
    await follow(camille, bob);
    await follow(bob, camille);

    const first = (await send(alice, bob, 'Premier message')).json().message;
    const second = (await send(alice, bob, 'Second message')).json().message;
    const another = (await send(camille, bob, 'Autre conversation')).json().message;
    const unread = (session: TestSession) => app.inject({
      url: '/api/messages/unread-count', headers: session.headers,
    });
    const inbox = (session: TestSession, query = '') => app.inject({
      url: `/api/messages/inbox${query}`, headers: session.headers,
    });
    const read = (session: TestSession, peer: TestSession, through: string) => app.inject({
      method: 'PUT', url: `${messagesUrl(peer)}/read-state`, headers: session.headers, payload: { through },
    });

    expect((await app.inject({ url: '/api/messages/inbox' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/messages/unread-count' })).statusCode).toBe(401);
    expect((await unread(alice)).json()).toEqual({ unreadCount: 0, groupUnreadCount: 0 });
    expect((await unread(bob)).json()).toEqual({ unreadCount: 3, groupUnreadCount: 0 });
    const firstPage = (await inbox(bob, '?limit=1')).json();
    expect(firstPage).toMatchObject({
      conversations: [{ peer: { id: camille.playerId }, lastMessage: another, unreadCount: 1 }],
      nextCursor: expect.any(String),
    });
    expect(firstPage.nextCursor).not.toBe(another.id);
    expect(firstPage.conversations[0]).not.toHaveProperty('position');
    const nextPage = `?before=${firstPage.nextCursor}&limit=1`;
    const previousConversation = {
      conversations: [{ peer: { id: alice.playerId }, lastMessage: second, unreadCount: 2 }],
      nextCursor: null,
    };
    expect((await inbox(bob, nextPage)).json()).toMatchObject(previousConversation);
    expect((await inbox(camille, nextPage)).statusCode).toBe(400);
    expect((await inbox(bob, `?before=${another.id}`)).statusCode).toBe(400);
    const cursor: string = firstPage.nextCursor;
    const changed = `${cursor.slice(0, -4)}${cursor.at(-4) === 'A' ? 'B' : 'A'}${cursor.slice(-3)}`;
    expect((await inbox(bob, `?before=${changed}`)).statusCode).toBe(400);

    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 25 * 60 * 60 * 1000);
    try {
      expect((await inbox(bob, nextPage)).statusCode).toBe(400);
    } finally {
      clock.mockRestore();
    }

    expect((await app.inject({
      method: 'POST', url: `/api/players/${bob.playerId}/block`, headers: camille.headers,
    })).statusCode).toBe(204);
    expect((await inbox(bob, nextPage)).json()).toMatchObject(previousConversation);
    expect((await inbox(alice)).json().conversations).toHaveLength(1);
    expect((await read(camille, alice, second.id)).statusCode).toBe(403);
    expect((await read(bob, alice, another.id)).statusCode).toBe(404);
    expect((await read(bob, alice, first.id)).statusCode).toBe(204);
    expect((await read(bob, alice, first.id)).statusCode).toBe(204);
    expect((await unread(bob)).json()).toEqual({ unreadCount: 1, groupUnreadCount: 0 });

    await app.inject({ method: 'DELETE', url: profileUrl(bob), headers: alice.headers });
    expect((await unread(bob)).json()).toEqual({ unreadCount: 0, groupUnreadCount: 0 });
    expect((await inbox(bob)).json().conversations).toHaveLength(0);
  });

  it('recalcule la suggestion GPS après le suivi et son retrait', async () => {
    for (const runner of [alice, bob]) {
      const activity = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers: runner.headers,
        payload: {
          activityType: 'run',
          startedAt: '2026-11-30T10:00:00.000Z',
          endedAt: '2026-11-30T10:15:00.000Z',
          durationSeconds: 900,
          distanceMeters: 1000,
          coordinates: [[2.30, 49.89], [2.31, 49.89]],
        },
      });
      expect(activity.statusCode).toBe(201);
    }

    const suggestions = () => app.inject({
      url: '/api/friends/suggestions', headers: alice.headers,
    });
    const initial = await suggestions();
    expect(initial.json().suggestions).toEqual([
      expect.objectContaining({ id: bob.playerId, reason: 'main-zone' }),
    ]);

    await follow(alice, bob);
    const followed = await app.inject({ url: profileUrl(bob), headers: alice.headers });
    expect(followed.json().following).toBe(true);
    expect((await suggestions()).json().suggestions).toEqual([]);

    const unfollowed = await app.inject({ method: 'DELETE', url: profileUrl(bob), headers: alice.headers });
    expect(unfollowed.statusCode).toBe(204);
    const reopened = await app.inject({ url: profileUrl(bob), headers: alice.headers });
    expect(reopened.json().following).toBe(false);
    expect((await suggestions()).json().suggestions).toEqual(initial.json().suggestions);
  });
});

describe('comptes sanctionnés : profil, trophées et conversations', () => {
  let app: FastifyInstance;
  let playerRepo: InMemoryPlayerRepository;
  let alice: TestSession;

  beforeEach(async () => {
    playerRepo = new InMemoryPlayerRepository();
    app = await buildTestApp({
      playerRepo,
      achievementRepo: {
        async readFacts() {
          return { activityCount: 0, longestRunMeters: 0, hasAppliedRaidDamage: false };
        },
        async readFeaturedIds() {
          return [];
        },
        async saveFeaturedIds() {},
        async listClaims() {
          return new Map();
        },
        async claim() {
          throw new Error('non utilisé');
        },
      },
    });
    alice = await registerPlayer(app, { username: 'alice_lectrice' });
  });

  afterEach(async () => {
    await app.close();
  });

  /** Un joueur inscrit par état de modération, nommé `prefixe_cas`. */
  const accounts = (prefix: string) =>
    accountsBySanction((key) => registerPlayer(app, { username: `${prefix}_${key}` }));

  /** Pose les sanctions après coup : suivis et messages échangés avant restent en place. */
  const sanction = (accounts: Record<SanctionKey, TestSession>) => {
    for (const key of SANCTION_KEYS) {
      const { status, suspendedUntil } = sanctionFor(key);
      playerRepo.setModerationStatus(accounts[key].playerId, status, suspendedUntil);
    }
  };

  const get = (url: string, viewer: TestSession) => app.inject({ url, headers: viewer.headers });

  async function befriend(first: TestSession, second: TestSession): Promise<void> {
    for (const [from, to] of [[first, second], [second, first]]) {
      const response = await app.inject({ method: 'PUT', url: profileUrl(to), headers: from.headers });
      expect(response.statusCode).toBe(204);
    }
  }

  /** Envoie un message et renvoie sa forme JSON, telle que l'API la sert. */
  async function send(from: TestSession, to: TestSession, text: string) {
    const response = await app.inject({
      method: 'POST',
      url: messagesUrl(to),
      headers: from.headers,
      payload: { text, clientMessageId: randomUUID() },
    });
    expect(response.statusCode).toBe(201);
    return response.json<{ message: { id: string } }>().message;
  }

  /**
   * Les sept accès directs d'un lecteur à un autre joueur (`through` : repère de lecture, et
   * message du pair visé par la modification et la suppression).
   */
  const directAccesses = (peerId: string, through: string) =>
    [
      { method: 'GET', url: `/api/friends/${peerId}` },
      { method: 'GET', url: `/api/friends/${peerId}/achievements` },
      { method: 'GET', url: `/api/friends/${peerId}/messages` },
      {
        method: 'POST',
        url: `/api/friends/${peerId}/messages`,
        payload: { text: 'Toujours là ?', clientMessageId: randomUUID() },
      },
      { method: 'PUT', url: `/api/friends/${peerId}/messages/read-state`, payload: { through } },
      { method: 'PATCH', url: `/api/friends/${peerId}/messages/${through}`, payload: { text: 'Modifié' } },
      { method: 'DELETE', url: `/api/friends/${peerId}/messages/${through}` },
    ] as const;

  it('profil, trophées et conversation : 404 comme un inconnu pour un compte banni, suspendu ou bloquant', async () => {
    const pairs = await accounts('pair');
    const received = new Map<SanctionKey, string>();
    for (const key of SANCTION_KEYS) {
      await befriend(alice, pairs[key]);
      received.set(key, (await send(pairs[key], alice, `Bonjour de ${key}`)).id);
    }
    sanction(pairs);
    const bloqueur = await registerPlayer(app, { username: 'pair_bloqueur' });
    await befriend(alice, bloqueur);
    const blockedMessage = (await send(bloqueur, alice, 'Avant le blocage')).id;
    const block = await app.inject({
      method: 'POST',
      url: `/api/players/${alice.playerId}/block`,
      headers: bloqueur.headers,
    });
    expect(block.statusCode).toBe(204);

    const unknownId = randomUUID();
    const hiddenPeers = [
      ...HIDDEN_SANCTIONS.map((key) => [key, pairs[key].playerId, received.get(key) ?? ''] as const),
      ['bloqueur', bloqueur.playerId, blockedMessage] as const,
    ];
    for (const [label, peerId, through] of hiddenPeers) {
      const unknownAccesses = directAccesses(unknownId, through);
      for (const [index, access] of directAccesses(peerId, through).entries()) {
        const hidden = await app.inject({ ...access, headers: alice.headers });
        const unknown = await app.inject({ ...unknownAccesses[index], headers: alice.headers });
        expect(unknown.statusCode).toBe(404);
        expect([hidden.statusCode, hidden.json()], `${label} : ${access.method} ${access.url}`).toEqual([
          404,
          unknown.json(),
        ]);
      }
    }

    // Suspension échue : tout reste accessible.
    const visible = directAccesses(pairs.echue.playerId, received.get('echue') ?? '');
    const statuses = [];
    for (const access of visible) {
      statuses.push((await app.inject({ ...access, headers: alice.headers })).statusCode);
    }
    // Le message visé est celui du pair : on ne modifie ni ne supprime que les siens.
    expect(statuses).toEqual([200, 200, 200, 201, 204, 404, 404]);
  });

  it('boîte de réception et pastille : conversation d’un compte sanctionné masquée, pagination intacte', async () => {
    const pairs = await accounts('boite');
    for (const key of SANCTION_KEYS) await befriend(alice, pairs[key]);
    // « echue » écrit en premier : sa conversation est la plus ancienne.
    await send(pairs.echue, alice, 'Premier message');
    for (const key of HIDDEN_SANCTIONS) await send(pairs[key], alice, `Message de ${key}`);
    // Première page lue avant la sanction : son repère vient de la conversation « sans_fin ».
    const firstPage = (await get('/api/messages/inbox?limit=1', alice)).json();
    expect(firstPage.conversations[0].peer.id).toBe(pairs.sans_fin.playerId);
    sanction(pairs);

    const inbox = (await get('/api/messages/inbox', alice)).json();
    expect(inbox.conversations).toEqual([
      expect.objectContaining({ peer: expect.objectContaining({ id: pairs.echue.playerId }), unreadCount: 1 }),
    ]);
    expect((await get('/api/messages/unread-count', alice)).json()).toEqual({ unreadCount: 1, groupUnreadCount: 0 });
    const nextPage = (await get(`/api/messages/inbox?before=${firstPage.nextCursor}&limit=1`, alice)).json();
    expect(nextPage).toEqual({
      conversations: [
        expect.objectContaining({ peer: expect.objectContaining({ id: pairs.echue.playerId }) }),
      ],
      nextCursor: null,
    });
  });

  it('compteurs du profil : abonnés et abonnements sanctionnés retranchés', async () => {
    const bob = await registerPlayer(app, { username: 'bob_compte' });
    const proches = await accounts('proche');
    for (const key of SANCTION_KEYS) await befriend(bob, proches[key]);
    sanction(proches);

    expect((await get(profileUrl(bob), alice)).json()).toMatchObject({
      followerCount: 1,
      followingCount: 1,
    });
  });

  it('lever la sanction rend tout : suivi, notification et conversation intacts', async () => {
    const bob = await registerPlayer(app, { username: 'bob_revient' });
    await befriend(alice, bob);
    const message = await send(bob, alice, 'Je reviens vite');
    playerRepo.setModerationStatus(bob.playerId, 'banned');

    expect((await get('/api/friends', alice)).json().friends).toEqual([]);
    expect((await get('/api/messages/inbox', alice)).json().conversations).toEqual([]);
    expect((await get('/api/messages/unread-count', alice)).json()).toEqual({ unreadCount: 0, groupUnreadCount: 0 });
    expect((await get('/api/notifications', alice)).json()).toEqual({ unreadCount: 0, notifications: [] });
    const refused = await app.inject({
      method: 'POST',
      url: messagesUrl(bob),
      headers: alice.headers,
      payload: { text: 'Tu es là ?', clientMessageId: randomUUID() },
    });
    expect(refused.statusCode).toBe(404);

    playerRepo.setModerationStatus(bob.playerId, 'active');
    expect((await get('/api/friends', alice)).json().friends.map((p: { id: string }) => p.id)).toEqual([
      bob.playerId,
    ]);
    expect((await get('/api/messages/inbox', alice)).json().conversations).toEqual([
      expect.objectContaining({ peer: expect.objectContaining({ id: bob.playerId }), lastMessage: message, unreadCount: 1 }),
    ]);
    expect((await get('/api/messages/unread-count', alice)).json()).toEqual({ unreadCount: 1, groupUnreadCount: 0 });
    expect((await get('/api/notifications', alice)).json()).toMatchObject({
      unreadCount: 1,
      notifications: [{ actor: { id: bob.playerId } }],
    });
    expect((await get(profileUrl(bob), alice)).json()).toMatchObject({ following: true, followsMe: true });
    // Le message refusé pendant le bannissement n'a pas été stocké.
    expect((await get(messagesUrl(bob), alice)).json().messages).toEqual([message]);
  });
});

describe('détail d’une sortie d’un ami', () => {
  const recording = seriesFixtureRecording(fixture.recording);
  const coordinates = fixture.coordinates.map(([longitude, latitude]): CoordinatePair => [longitude, latitude]);

  /** Série attendue par un ami : celle de la fixture commune, sans aucune position. */
  const withoutPositions = (series: (number | null)[][][]) =>
    series.map((portion) => portion.map((point) => [...point.slice(0, 4), null, null]));
  const notFound = { error: 'Sortie introuvable.' };

  let app: FastifyInstance;
  let playerRepo: InMemoryPlayerRepository;
  let activityRepo: InMemoryActivityRepository;
  let socialRepo: InMemorySocialRepository;
  /** Propriétaire de la sortie (compte public au départ). */
  let owner: TestSession;
  /** Ami réciproque du propriétaire. */
  let friend: TestSession;
  /** Ne suit personne. */
  let stranger: TestSession;
  let activityId: string;

  beforeEach(async () => {
    playerRepo = new InMemoryPlayerRepository();
    activityRepo = new InMemoryActivityRepository();
    socialRepo = new InMemorySocialRepository(playerRepo, activityRepo);
    const moderationRepo = new InMemoryModerationRepository(playerRepo, socialRepo);
    app = await buildTestApp({ playerRepo, activityRepo, socialRepo, moderationRepo });
    [owner, friend, stranger] = await Promise.all([
      registerPlayer(app),
      registerPlayer(app),
      registerPlayer(app),
    ]);
    await follow(friend, owner);
    await follow(owner, friend);
    activityId = await storeFixtureRun(owner);
  });

  afterEach(async () => {
    await app.close();
  });

  async function follow(from: TestSession, to: TestSession): Promise<void> {
    const response = await app.inject({ method: 'PUT', url: `/api/friends/${to.playerId}`, headers: from.headers });
    expect(response.statusCode).toBe(204);
  }

  /** Sortie du parcours de la fixture commune, enregistrée par le téléphone. */
  async function storeFixtureRun(session: TestSession): Promise<string> {
    const activity = await activityRepo.create({
      id: randomUUID(),
      playerId: session.playerId,
      activityType: 'run',
      startedAt: new Date(recording.events[0].timestampMs),
      endedAt: new Date(recording.events[recording.events.length - 1].timestampMs),
      durationSeconds: 408,
      distanceMeters: 1279,
      elevationGainMeters: 3,
      coordinates,
      recording,
      xpEarned: 14,
      createdAt: new Date(),
    });
    return activity.id;
  }

  const detail = (viewer: TestSession | null, playerId: string, id: string) =>
    app.inject({ url: `/api/friends/${playerId}/activities/${id}`, headers: viewer?.headers });

  const setTrackPrivacy = (session: TestSession, visibility: 'owner' | 'followers', maskMeters: number) =>
    app.inject({
      method: 'PUT',
      url: '/api/players/me/track-privacy',
      headers: session.headers,
      payload: { visibility, maskMeters },
    });

  /** Distance minimale entre des positions et le départ ou l'arrivée réels de la sortie. */
  const closestToEnds = (positions: CoordinatePair[]) =>
    Math.min(
      ...positions.flatMap(([longitude, latitude]) =>
        [coordinates[0], coordinates[coordinates.length - 1]].map(([lng, lat]) =>
          distanceMeters({ longitude, latitude }, { longitude: lng, latitude: lat }),
        ),
      ),
    );

  const setVisibility = (session: TestSession, accountVisibility: 'public' | 'private') =>
    app.inject({
      method: 'PUT',
      url: '/api/players/me/visibility',
      headers: session.headers,
      payload: { accountVisibility },
    });

  it('exige une session', async () => {
    expect((await detail(null, owner.playerId, activityId)).statusCode).toBe(401);
  });

  it('400 pour un identifiant de joueur ou de sortie invalide', async () => {
    expect((await detail(friend, 'pas-un-uuid', activityId)).statusCode).toBe(400);
    expect((await detail(friend, owner.playerId, 'pas-un-uuid')).statusCode).toBe(400);
  });

  it('renvoie la sortie d’un ami en liste blanche, sans aucune position', async () => {
    const response = await detail(friend, owner.playerId, activityId);

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = response.json();
    expect(Object.keys(body).sort()).toEqual(['activity', 'player']);
    expect(Object.keys(body.player).sort()).toEqual([
      'accountVisibility',
      'avatarUrl',
      'createdAt',
      'equippedFrame',
      'experience',
      'id',
      'level',
      'practicedSport',
      'username',
    ]);
    expect(Object.keys(body.activity).sort()).toEqual([
      'activityType',
      'deviceName',
      'distanceMeters',
      'durationSeconds',
      'elapsedSeconds',
      'elevationGainMeters',
      'endedAt',
      'id',
      'origin',
      'series',
      'startedAt',
      'xpEarned',
    ]);
    expect(body.player.id).toBe(owner.playerId);
    expect(body.activity).toMatchObject({
      id: activityId,
      activityType: 'run',
      startedAt: new Date(recording.events[0].timestampMs).toISOString(),
      durationSeconds: 408,
      distanceMeters: 1279,
      elevationGainMeters: 3,
      elapsedSeconds: recording.elapsedDurationMs / 1000,
      origin: 'phone',
      deviceName: null,
      xpEarned: 14,
    });

    // Temps, distance, altitude et vitesse de toute la sortie, mais aucune position.
    expect(body.activity.series).toEqual(withoutPositions(fixture.expected.series));
    expect(response.body).not.toContain(String(coordinates[0][0]));
  });

  it('carte cachée : aucune position, quel que soit le rayon choisi', async () => {
    for (const maskMeters of [0, 1000]) {
      expect((await setTrackPrivacy(owner, 'owner', maskMeters)).statusCode).toBe(200);

      const { activity } = (await detail(friend, owner.playerId, activityId)).json();

      expect(activity.series).toEqual(withoutPositions(fixture.expected.series));
    }
  });

  it('carte montrée : positions hors des disques seulement, sans rayon ni graine', async () => {
    expect((await setTrackPrivacy(owner, 'followers', 100)).statusCode).toBe(200);
    const response = await detail(friend, owner.playerId, activityId);
    const { activity } = response.json();
    const points: (number | null)[][] = activity.series.flat();

    expect(points.length).toBeGreaterThan(0);
    expect(points[0].slice(0, 2)).toEqual([0, 0]);
    // Disque de R décalé de R/2 au plus (#210) : rien de visible à moins de R/2 = 50 m.
    expect(closestToEnds(points.map((point) => [point[4] as number, point[5] as number]))).toBeGreaterThanOrEqual(49.5);
    expect(response.body).not.toMatch(/mask|seed|privacy/i);
    // Un étranger au compte ne la voit toujours pas.
    expect((await detail(stranger, owner.playerId, activityId)).statusCode).toBe(404);
  });

  it('fil : vignette masquée seulement quand la carte est montrée', async () => {
    const feed = async () => {
      const response = await app.inject({ url: '/api/friends/activities', headers: friend.headers });
      expect(response.statusCode).toBe(200);
      expect(response.body).not.toMatch(/mask|seed|privacy/i);
      return response.json().activities;
    };

    // Graine fixe : avec une graine tirée au hasard, le disque de 1000 m laisse parfois plus de
    // 200 m visibles sur ce parcours (environ 1,6 % des graines) et le test échouait au hasard.
    playerRepo.setTrackMaskSeed(owner.playerId, 'graine-du-test-vignette');
    expect((await feed())[0]).toMatchObject({ id: activityId, trace: null });

    expect((await setTrackPrivacy(owner, 'followers', 100)).statusCode).toBe(200);
    const [shared] = await feed();
    expect(shared.trace.length).toBeGreaterThan(0);
    expect(closestToEnds(shared.trace.flat())).toBeGreaterThanOrEqual(49.5);

    // Presque tout masqué : pas de vignette du tout.
    expect((await setTrackPrivacy(owner, 'followers', 1000)).statusCode).toBe(200);
    expect((await feed())[0].trace).toBeNull();
  });

  it('compte privé : la sortie est réservée à ses amis réciproques', async () => {
    await follow(stranger, owner);
    expect((await setVisibility(owner, 'private')).statusCode).toBe(200);

    expect((await detail(friend, owner.playerId, activityId)).statusCode).toBe(200);
    const follower = await detail(stranger, owner.playerId, activityId);
    expect(follower.statusCode).toBe(404);
    expect(follower.json()).toEqual(notFound);
  });

  it('même 404 pour chaque refus, sans dire si la sortie existe', async () => {
    const third = await registerPlayer(app);
    await follow(friend, third);
    await follow(third, friend);
    const thirdActivityId = await storeFixtureRun(third);

    const refusals = [
      // Sa propre sortie se lit par /api/activities/:id.
      await detail(owner, owner.playerId, activityId),
      await detail(friend, randomUUID(), activityId),
      // Compte public, mais lecteur non abonné.
      await detail(stranger, owner.playerId, activityId),
      // Sortie d'un autre ami demandée sous l'identifiant du propriétaire.
      await detail(friend, owner.playerId, thirdActivityId),
      await detail(friend, owner.playerId, randomUUID()),
    ];

    for (const response of refusals) {
      expect(response.statusCode).toBe(404);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual(notFound);
    }
    // Contrôle : la sortie du troisième joueur reste lisible sous son propre identifiant.
    expect((await detail(friend, third.playerId, thirdActivityId)).statusCode).toBe(200);
  });

  it('bloqué dans un sens ou dans l’autre : 404, même si un suivi subsiste', async () => {
    const restoreFriendship = async () => {
      await socialRepo.follow(friend.playerId, owner.playerId);
      await socialRepo.follow(owner.playerId, friend.playerId);
    };
    const block = (from: TestSession, to: TestSession) =>
      app.inject({ method: 'POST', url: `/api/players/${to.playerId}/block`, headers: from.headers });
    const unblock = (from: TestSession, to: TestSession) =>
      app.inject({ method: 'DELETE', url: `/api/players/${to.playerId}/block`, headers: from.headers });

    for (const [blocker, blocked] of [
      [owner, friend],
      [friend, owner],
    ]) {
      expect((await block(blocker, blocked)).statusCode).toBe(204);
      // Le blocage retire les suivis ; on les rétablit pour ne tester que le blocage.
      await restoreFriendship();

      const response = await detail(friend, owner.playerId, activityId);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual(notFound);

      expect((await unblock(blocker, blocked)).statusCode).toBe(204);
    }
    expect((await detail(friend, owner.playerId, activityId)).statusCode).toBe(200);
  });

  it('compte banni ou suspendu : même 404 qu’un joueur inconnu, suspension échue lisible', async () => {
    // Un propriétaire par état de modération, ami réciproque du lecteur, avec une sortie.
    const owners = await accountsBySanction((key) => registerPlayer(app, { username: `sortie_${key}` }));
    const activityIds = new Map<SanctionKey, string>();
    for (const key of SANCTION_KEYS) {
      await follow(friend, owners[key]);
      await follow(owners[key], friend);
      activityIds.set(key, await storeFixtureRun(owners[key]));
    }
    // Sanctions posées après coup : suivis et sorties restent en place.
    for (const key of SANCTION_KEYS) {
      const { status, suspendedUntil } = sanctionFor(key);
      playerRepo.setModerationStatus(owners[key].playerId, status, suspendedUntil);
    }

    const unknown = await detail(friend, randomUUID(), activityId);
    expect(unknown.statusCode).toBe(404);
    for (const key of HIDDEN_SANCTIONS) {
      const hidden = await detail(friend, owners[key].playerId, activityIds.get(key) ?? '');
      expect([hidden.statusCode, hidden.json()], key).toEqual([404, unknown.json()]);
      expect(hidden.headers['cache-control']).toBe('no-store');
    }
    const expired = await detail(friend, owners.echue.playerId, activityIds.get('echue') ?? '');
    expect(expired.statusCode).toBe(200);
    expect(expired.json().player.id).toBe(owners.echue.playerId);
  });

  it('séance de montre sans GPS : série vide et marque de la montre, sans son identifiant', async () => {
    const imported = await app.inject({
      method: 'POST',
      url: '/api/activities',
      headers: owner.headers,
      payload: {
        activityType: 'bike',
        startedAt: '2026-11-21T07:00:00.000Z',
        endedAt: '2026-11-21T08:02:00.000Z',
        durationSeconds: 3600,
        distanceMeters: 30_000,
        external: { source: 'health-connect', id: 'hc-secret-42', deviceName: 'Garmin Edge 540' },
      },
    });
    expect(imported.statusCode).toBe(201);

    const response = await detail(friend, owner.playerId, imported.json().activityId);

    expect(response.statusCode).toBe(200);
    expect(response.json().activity).toMatchObject({
      origin: 'watch',
      deviceName: 'Garmin',
      elapsedSeconds: 3720,
      series: [],
    });
    expect(response.body).not.toContain('hc-secret-42');
    expect(response.body).not.toContain('Edge 540');
  });
});

describe('conversation 1 à 1 : répondre, modifier et supprimer un message', () => {
  const MINUTE = 60 * 1000;
  const MESSAGE_NOT_FOUND = { error: 'Message introuvable.', code: 'MESSAGE_NOT_FOUND' };
  const EDIT_WINDOW_CLOSED = {
    error: 'Le délai de 15 minutes pour modifier ce message est passé.',
    code: 'EDIT_WINDOW_CLOSED',
  };
  const MESSAGE_DELETED = { error: 'Ce message a été supprimé.', code: 'MESSAGE_DELETED' };
  const REPLY_UNAVAILABLE = { error: 'Le message auquel tu réponds n’est plus disponible.', code: 'REPLY_UNAVAILABLE' };

  interface MessageBody {
    id: string;
    senderId: string;
    text: string;
    createdAt: string;
    seen?: boolean;
    editedAt: string | null;
    deleted: boolean;
    replyTo: { id: string; senderId: string; text: string | null; deleted: boolean } | null;
  }

  let app: FastifyInstance;
  let alice: TestSession;
  let bob: TestSession;
  let camille: TestSession;
  /** Avance de l'horloge des modifications sur l'heure réelle, en millisecondes. */
  let clockOffset: number;

  beforeEach(async () => {
    clockOffset = 0;
    app = await buildTestApp({ messageClock: () => new Date(Date.now() + clockOffset) });
    [alice, bob, camille] = await Promise.all([registerPlayer(app), registerPlayer(app), registerPlayer(app)]);
    for (const [from, to] of [[alice, bob], [bob, alice], [alice, camille], [camille, alice]]) {
      expect((await app.inject({ method: 'PUT', url: profileUrl(to), headers: from.headers })).statusCode).toBe(204);
    }
  });

  afterEach(async () => {
    await app.close();
  });

  const post = (from: TestSession, to: TestSession, payload: object) =>
    app.inject({ method: 'POST', url: messagesUrl(to), headers: from.headers, payload });

  async function write(from: TestSession, to: TestSession, text: string, replyToId?: string): Promise<MessageBody> {
    const response = await post(from, to, { clientMessageId: randomUUID(), text, ...(replyToId ? { replyToId } : {}) });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ message: MessageBody }>().message;
  }

  const edit = (from: TestSession, to: TestSession, messageId: string, text: unknown) =>
    app.inject({ method: 'PATCH', url: `${messagesUrl(to)}/${messageId}`, headers: from.headers, payload: { text } });

  const remove = (from: TestSession, to: TestSession, messageId: string) =>
    app.inject({ method: 'DELETE', url: `${messagesUrl(to)}/${messageId}`, headers: from.headers });

  async function history(viewer: TestSession, peer: TestSession): Promise<MessageBody[]> {
    const response = await app.inject({ url: messagesUrl(peer), headers: viewer.headers });
    expect(response.statusCode).toBe(200);
    return response.json<{ messages: MessageBody[] }>().messages;
  }

  async function unread(session: TestSession): Promise<number> {
    const response = await app.inject({ url: '/api/messages/unread-count', headers: session.headers });
    return response.json<{ unreadCount: number }>().unreadCount;
  }

  it('répond à un message de la conversation, avec un extrait de 160 caractères du message cité', async () => {
    const question = await write(bob, alice, `${'Tu viens samedi ? '.repeat(12)}Réponds vite.`);
    const answer = await write(alice, bob, 'Oui', question.id.toUpperCase());

    expect(answer).toEqual({
      id: answer.id,
      senderId: alice.playerId,
      text: 'Oui',
      createdAt: answer.createdAt,
      editedAt: null,
      deleted: false,
      replyTo: {
        id: question.id,
        senderId: bob.playerId,
        text: Array.from('Tu viens samedi ? '.repeat(12)).slice(0, 160).join(''),
        deleted: false,
      },
    });
    expect(question).toMatchObject({ editedAt: null, deleted: false, replyTo: null });
    // Même forme dans l'historique, des deux côtés, et dans la boîte de réception.
    expect(await history(bob, alice)).toEqual([question, answer].map((message) => (
      message.senderId === bob.playerId ? { ...message, seen: false } : message
    )));
    const inbox = await app.inject({ url: '/api/messages/inbox', headers: bob.headers });
    expect(inbox.json().conversations[0].lastMessage).toEqual(answer);

    // `replyToId` absent ou null : un message ordinaire.
    const plain = await post(alice, bob, { clientMessageId: randomUUID(), text: 'Sans réponse', replyToId: null });
    expect(plain.statusCode).toBe(201);
    expect(plain.json().message.replyTo).toBeNull();
    expect((await post(alice, bob, { clientMessageId: randomUUID(), text: 'x', replyToId: 'pas-un-uuid' })).statusCode)
      .toBe(400);
  });

  it('refuse une réponse à un message inconnu, d’une autre conversation ou supprimé (409 REPLY_UNAVAILABLE)', async () => {
    const elsewhere = await write(camille, alice, 'Autre conversation');
    const removed = await write(bob, alice, 'Bientôt supprimé');
    expect((await remove(bob, alice, removed.id)).statusCode).toBe(204);

    for (const replyToId of [randomUUID(), elsewhere.id, removed.id]) {
      const response = await post(alice, bob, { clientMessageId: randomUUID(), text: 'Réponse', replyToId });
      expect(response.statusCode).toBe(409);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual(REPLY_UNAVAILABLE);
    }
    // Aucune réponse enregistrée, et le message supprimé n’apparaît plus.
    expect(await history(alice, bob)).toEqual([]);
  });

  it('dédoublonne un réessai avec le même message cité, 409 pour une autre cible ou après une modification', async () => {
    const question = await write(bob, alice, 'Tu viens ?');
    const other = await write(bob, alice, 'Et Camille ?');
    const submission = { clientMessageId: randomUUID(), text: 'Oui', replyToId: question.id };

    const [first, retry] = await Promise.all([post(alice, bob, submission), post(alice, bob, submission)]);
    expect([first.statusCode, retry.statusCode]).toEqual([201, 201]);
    expect(retry.json()).toEqual(first.json());
    expect((await post(alice, bob, { ...submission, replyToId: other.id })).statusCode).toBe(409);
    expect((await post(alice, bob, { clientMessageId: submission.clientMessageId, text: 'Oui' })).statusCode).toBe(409);

    // Modifié ou supprimé depuis : le réessai n'est plus le même message.
    const sent = first.json<{ message: MessageBody }>().message;
    expect((await edit(alice, bob, sent.id, 'Oui, à 9 h')).statusCode).toBe(200);
    expect((await post(alice, bob, submission)).json()).toEqual({ error: 'Cet envoi est déjà associé à un autre message.' });
    expect((await remove(alice, bob, sent.id)).statusCode).toBe(204);
    expect((await post(alice, bob, { ...submission, text: 'Oui, à 9 h' })).statusCode).toBe(409);
  });

  it('modifie son message pendant 15 minutes, à sa place, puis refuse (409 EDIT_WINDOW_CLOSED)', async () => {
    const first = await write(alice, bob, 'Rendez-vous à 9 h');
    const second = await write(bob, alice, 'D’accord');

    clockOffset = 14 * MINUTE;
    const response = await edit(alice, bob, first.id, '  Rendez-vous à 10 h  ');
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const edited = response.json<{ message: MessageBody }>().message;
    expect(edited).toEqual({ ...first, text: 'Rendez-vous à 10 h', editedAt: edited.editedAt });
    expect(Date.parse(edited.editedAt ?? '')).toBeGreaterThanOrEqual(Date.parse(first.createdAt) + 14 * MINUTE);
    // Il garde sa place, et l'autre joueur lit le nouveau texte.
    expect((await history(bob, alice)).map(({ id, text }) => [id, text])).toEqual([
      [first.id, 'Rendez-vous à 10 h'],
      [second.id, 'D’accord'],
    ]);

    // Même texte : 200 sans nouvelle heure de modification, même après le délai (réessai).
    clockOffset = 20 * MINUTE;
    const same = await edit(alice, bob, first.id, 'Rendez-vous à 10 h');
    expect(same.statusCode).toBe(200);
    expect(same.json().message.editedAt).toBe(edited.editedAt);
    const late = await edit(alice, bob, first.id, 'Rendez-vous à 11 h');
    expect(late.statusCode).toBe(409);
    expect(late.json()).toEqual(EDIT_WINDOW_CLOSED);
    clockOffset = 15 * MINUTE;
    expect((await edit(alice, bob, first.id, 'Rendez-vous à 11 h')).json()).toEqual(EDIT_WINDOW_CLOSED);
  });

  it('ne modifie ni ne supprime que ses propres messages de cette conversation (404 MESSAGE_NOT_FOUND)', async () => {
    const fromBob = await write(bob, alice, 'Message de Bob');
    const fromCamille = await write(alice, camille, 'Message pour Camille');

    for (const messageId of [fromBob.id, fromCamille.id, randomUUID()]) {
      for (const response of [await edit(alice, bob, messageId, 'Piraté'), await remove(alice, bob, messageId)]) {
        expect(response.statusCode).toBe(404);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.json()).toEqual(MESSAGE_NOT_FOUND);
      }
    }
    expect((await history(alice, bob))[0]).toMatchObject({ id: fromBob.id, text: 'Message de Bob', deleted: false });
  });

  it('contrôle la session, les identifiants, le texte, le joueur et le suivi réciproque', async () => {
    const mine = await write(alice, bob, 'Salut');
    const url = `${messagesUrl(bob)}/${mine.id}`;
    expect((await app.inject({ method: 'PATCH', url, payload: { text: 'x' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(401);

    const invalidParams = { error: 'Paramètres de conversation invalides.' };
    expect((await edit(alice, bob, 'pas-un-uuid', 'x')).json()).toEqual(invalidParams);
    expect((await remove(alice, bob, 'pas-un-uuid')).json()).toEqual(invalidParams);
    const invalidText = { error: 'Le message doit contenir entre 1 et 2 000 caractères.' };
    for (const text of ['   ', 'x'.repeat(2001), 42]) {
      const response = await edit(alice, bob, mine.id, text);
      expect([response.statusCode, response.json()]).toEqual([400, invalidText]);
    }
    const extra = await app.inject({
      method: 'PATCH', url, headers: alice.headers, payload: { text: 'x', clientMessageId: randomUUID() },
    });
    expect(extra.statusCode).toBe(400);

    const stranger = { ...bob, playerId: randomUUID() };
    expect((await edit(alice, stranger, mine.id, 'x')).json()).toEqual({ error: 'Joueur introuvable.' });
    expect((await remove(alice, stranger, mine.id)).statusCode).toBe(404);

    await app.inject({ method: 'DELETE', url: profileUrl(bob), headers: alice.headers });
    const forbidden = { error: 'Il faut vous suivre mutuellement pour discuter.' };
    expect([(await edit(alice, bob, mine.id, 'x')).statusCode, (await edit(alice, bob, mine.id, 'x')).json()])
      .toEqual([403, forbidden]);
    expect((await remove(alice, bob, mine.id)).statusCode).toBe(403);
  });

  it('supprime pour tout le monde, de façon idempotente et sans trace dans l’historique ni la boîte', async () => {
    const question = await write(bob, alice, 'Tu viens ?');
    const answer = await write(alice, bob, 'Oui', question.id);
    clockOffset = 5 * MINUTE;
    expect((await edit(alice, bob, answer.id, 'Oui, à 9 h')).statusCode).toBe(200);

    // Sans limite de temps, et deux fois de suite.
    clockOffset = 48 * 60 * MINUTE;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await remove(alice, bob, answer.id);
      expect(response.statusCode).toBe(204);
      expect(response.body).toBe('');
      expect(response.headers['cache-control']).toBe('no-store');
    }

    // Comme sur Instagram, le message disparaît : la boîte reprend le message précédent.
    expect(await history(bob, alice)).toEqual([{ ...question, seen: false }]);
    expect(await history(alice, bob)).toEqual([question]);
    const inbox = await app.inject({ url: '/api/messages/inbox', headers: bob.headers });
    expect(inbox.json().conversations[0].lastMessage).toEqual(question);

    const response = await edit(alice, bob, answer.id, 'Finalement non');
    expect([response.statusCode, response.json()]).toEqual([409, MESSAGE_DELETED]);

    // Une réponse au message supprimé le montre supprimé, sans texte.
    const reply = await write(bob, alice, 'Tu es sûre ?', question.id);
    expect((await remove(bob, alice, question.id)).statusCode).toBe(204);
    expect((await history(alice, bob)).find(({ id }) => id === reply.id)?.replyTo).toEqual({
      id: question.id,
      senderId: bob.playerId,
      text: null,
      deleted: true,
    });
  });

  it('pagine depuis un repère supprimé et retire de la boîte une conversation toute supprimée', async () => {
    const first = await write(alice, bob, 'Premier');
    const second = await write(alice, bob, 'Second');
    const third = await write(alice, bob, 'Troisième');
    const newest = await app.inject({ url: `${messagesUrl(bob)}?limit=1`, headers: alice.headers });
    expect(newest.json().nextCursor).toBe(third.id);

    // Le plus ancien message chargé est supprimé avant « Messages précédents ».
    expect((await remove(alice, bob, third.id)).statusCode).toBe(204);
    expect((await remove(alice, bob, second.id)).statusCode).toBe(204);
    const previous = await app.inject({
      url: `${messagesUrl(bob)}?before=${third.id}`, headers: alice.headers,
    });
    expect(previous.json()).toEqual({ messages: [{ ...first, seen: false }], nextCursor: null });

    expect((await remove(alice, bob, first.id)).statusCode).toBe(204);
    expect(await history(bob, alice)).toEqual([]);
    const inbox = await app.inject({ url: '/api/messages/inbox', headers: bob.headers });
    expect(inbox.json().conversations).toEqual([]);
  });

  it('ne compte plus un message supprimé avant d’être lu', async () => {
    const first = await write(alice, bob, 'Premier');
    await write(alice, bob, 'Second');
    expect(await unread(bob)).toBe(2);

    expect((await remove(alice, bob, first.id)).statusCode).toBe(204);
    expect(await unread(bob)).toBe(1);
    const inbox = await app.inject({ url: '/api/messages/inbox', headers: bob.headers });
    expect(inbox.json().conversations[0].unreadCount).toBe(1);
  });
});
