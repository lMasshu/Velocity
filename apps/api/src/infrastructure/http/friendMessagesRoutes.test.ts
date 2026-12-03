import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, registerPlayer, type TestSession } from '../../test/testApp.js';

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

    for (const [from, to] of [[alice, bob], [bob, alice]]) {
      const response = await app.inject({ url: messagesUrl(to), headers: from.headers });
      expect(response.json().messages).toEqual([first.json().message, second.json().message]);
    }

    const newest = await app.inject({ url: `${messagesUrl(bob)}?limit=1`, headers: alice.headers });
    expect(newest.json()).toEqual({
      messages: [second.json().message], nextCursor: second.json().message.id,
    });
    const previous = await app.inject({
      url: `${messagesUrl(bob)}?before=${newest.json().nextCursor}`, headers: alice.headers,
    });
    expect(previous.json()).toEqual({ messages: [first.json().message], nextCursor: null });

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
    expect(original.json().messages).toEqual([first.json().message, second.json().message]);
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
    const reopened = await app.inject({ url: messagesUrl(alice), headers: bob.headers });
    expect(reopened.json().messages).toEqual(history.json().messages);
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
    expect((await unread(alice)).json()).toEqual({ unreadCount: 0 });
    expect((await unread(bob)).json()).toEqual({ unreadCount: 3 });
    const firstPage = (await inbox(bob, '?limit=1')).json();
    expect(firstPage).toMatchObject({
      conversations: [{ peer: { id: camille.playerId }, lastMessage: another, unreadCount: 1 }],
      nextCursor: another.id,
    });
    expect((await inbox(bob, `?before=${firstPage.nextCursor}&limit=1`)).json()).toMatchObject({
      conversations: [{ peer: { id: alice.playerId }, lastMessage: second, unreadCount: 2 }],
      nextCursor: null,
    });
    expect((await inbox(alice)).json().conversations).toHaveLength(1);
    expect((await read(camille, alice, second.id)).statusCode).toBe(403);
    expect((await read(bob, alice, another.id)).statusCode).toBe(404);
    expect((await read(bob, alice, first.id)).statusCode).toBe(204);
    expect((await read(bob, alice, first.id)).statusCode).toBe(204);
    expect((await unread(bob)).json()).toEqual({ unreadCount: 2 });

    await app.inject({ method: 'DELETE', url: profileUrl(bob), headers: alice.headers });
    expect((await unread(bob)).json()).toEqual({ unreadCount: 1 });
    expect((await inbox(bob)).json().conversations).toHaveLength(1);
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
