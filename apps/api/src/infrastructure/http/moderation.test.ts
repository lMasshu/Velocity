import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, registerPlayer, type TestSession } from '../../test/testApp.js';
import { InMemoryActivityRepository } from '../repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryModerationRepository } from '../repositories/inMemory/inMemoryModerationRepo.js';
import { InMemoryPlayerRepository } from '../repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemorySocialRepository } from '../repositories/inMemory/inMemorySocialRepo.js';

describe('blocages et signalements', () => {
  let app: FastifyInstance;
  let moderation: InMemoryModerationRepository;
  let alice: TestSession;
  let bob: TestSession;
  let camille: TestSession;

  beforeEach(async () => {
    const playerRepo = new InMemoryPlayerRepository();
    const activityRepo = new InMemoryActivityRepository();
    const socialRepo = new InMemorySocialRepository(playerRepo, activityRepo);
    moderation = new InMemoryModerationRepository(playerRepo, socialRepo);
    app = await buildTestApp({ playerRepo, activityRepo, socialRepo, moderationRepo: moderation });
    alice = await registerPlayer(app, { username: 'alice_bloque' });
    bob = await registerPlayer(app, { username: 'bob_bloque' });
    camille = await registerPlayer(app, { username: 'camille_temoin' });
  });

  afterEach(async () => {
    await app.close();
  });

  const follow = (from: TestSession, to: TestSession) =>
    app.inject({ method: 'PUT', url: `/api/friends/${to.playerId}`, headers: from.headers });
  const profile = (viewer: TestSession, of: TestSession) =>
    app.inject({ method: 'GET', url: `/api/friends/${of.playerId}`, headers: viewer.headers });
  const block = (from: TestSession, to: TestSession) =>
    app.inject({ method: 'POST', url: `/api/players/${to.playerId}/block`, headers: from.headers });
  const unblock = (from: TestSession, to: TestSession) =>
    app.inject({ method: 'DELETE', url: `/api/players/${to.playerId}/block`, headers: from.headers });
  const search = async (viewer: TestSession, q: string) =>
    (
      await app.inject({ method: 'GET', url: `/api/players?q=${q}`, headers: viewer.headers })
    ).json().players.map((p: { username: string }) => p.username) as string[];
  const friendIds = async (viewer: TestSession) =>
    (await app.inject({ method: 'GET', url: '/api/friends', headers: viewer.headers }))
      .json()
      .friends.map((p: { id: string }) => p.id) as string[];

  it('bloquer rend les deux joueurs introuvables l’un pour l’autre et retire leurs suivis', async () => {
    await follow(alice, bob);
    await follow(bob, alice);
    expect(await search(alice, 'bloque')).toContain('bob_bloque');

    expect((await block(alice, bob)).statusCode).toBe(204);

    // Plus amis, dans aucun sens.
    expect(await friendIds(alice)).not.toContain(bob.playerId);
    expect(await friendIds(bob)).not.toContain(alice.playerId);
    // Profil introuvable, dans les deux sens.
    expect((await profile(alice, bob)).statusCode).toBe(404);
    expect((await profile(bob, alice)).statusCode).toBe(404);
    // Absent des recherches de la communauté, dans les deux sens.
    expect(await search(alice, 'bloque')).not.toContain('bob_bloque');
    expect(await search(bob, 'bloque')).not.toContain('alice_bloque');
    // Impossible de se suivre à nouveau.
    expect((await follow(bob, alice)).statusCode).toBe(404);
    expect((await follow(alice, bob)).statusCode).toBe(404);
    // Les autres joueurs ne sont pas touchés.
    expect(await search(camille, 'bloque')).toEqual(
      expect.arrayContaining(['alice_bloque', 'bob_bloque']),
    );

    const blocked = await app.inject({
      method: 'GET',
      url: '/api/players/me/blocked',
      headers: alice.headers,
    });
    expect(blocked.json().players.map((p: { id: string }) => p.id)).toEqual([bob.playerId]);
    expect(blocked.json().players[0]).not.toHaveProperty('email');
  });

  it('débloquer rend les comptes visibles, sans les remettre en amis', async () => {
    await follow(alice, bob);
    await follow(bob, alice);
    await block(alice, bob);

    expect((await unblock(alice, bob)).statusCode).toBe(204);
    expect((await profile(bob, alice)).statusCode).toBe(200);
    expect((await profile(alice, bob)).json()).toMatchObject({
      following: false,
      followsMe: false,
    });
    expect(await search(bob, 'bloque')).toContain('alice_bloque');
    expect(await friendIds(alice)).toEqual([]);
    // De nouveau possible de se suivre.
    expect((await follow(bob, alice)).statusCode).toBe(204);
    const list = await app.inject({
      method: 'GET',
      url: '/api/players/me/blocked',
      headers: alice.headers,
    });
    expect(list.json().players).toEqual([]);
  });

  it('seul celui qui bloque peut débloquer', async () => {
    await block(alice, bob);
    await unblock(bob, alice); // sans effet : c'est Alice qui a bloqué
    expect((await profile(bob, alice)).statusCode).toBe(404);
  });

  it('refuse de se bloquer soi-même ou de bloquer un joueur inconnu', async () => {
    expect((await block(alice, alice)).statusCode).toBe(400);
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/players/00000000-0000-4000-8000-000000000000/block',
      headers: alice.headers,
    });
    expect(unknown.statusCode).toBe(404);
    const anonymous = await app.inject({ method: 'POST', url: `/api/players/${bob.playerId}/block` });
    expect(anonymous.statusCode).toBe(401);
  });

  it('enregistre un signalement avec son motif et son message', async () => {
    const report = (payload: { reason: string; message?: string }, target = bob) =>
      app.inject({
        method: 'POST',
        url: `/api/players/${target.playerId}/reports`,
        headers: alice.headers,
        payload,
      });

    const created = await report({ reason: 'harassment', message: '  Messages insultants.  ' });
    expect(created.statusCode).toBe(201);
    expect(moderation.reports).toEqual([
      {
        reporterId: alice.playerId,
        reportedId: bob.playerId,
        reason: 'harassment',
        message: 'Messages insultants.',
      },
    ]);
    // Sans message : accepté, sauf pour le motif « Autre ».
    expect((await report({ reason: 'spam' })).statusCode).toBe(201);
    expect((await report({ reason: 'other' })).statusCode).toBe(400);
    expect((await report({ reason: 'other', message: 'Pseudo trompeur' })).statusCode).toBe(201);
    expect((await report({ reason: 'insulte' })).statusCode).toBe(400);
    expect((await report({ reason: 'spam', message: 'x'.repeat(1001) })).statusCode).toBe(400);
    expect((await report({ reason: 'spam' }, alice)).statusCode).toBe(400);
    expect(moderation.reports).toHaveLength(3);
  });
});
