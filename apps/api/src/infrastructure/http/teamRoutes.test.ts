import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ActivityType } from '../../core/entities/activity.js';
import {
  accountsBySanction,
  HIDDEN_SANCTIONS,
  sanctionFor,
  type SanctionKey,
} from '../../test/accountSanctions.js';
import { buildTestApp, type TestSession } from '../../test/testApp.js';
import { InMemoryActivityRepository } from '../repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryModerationRepository } from '../repositories/inMemory/inMemoryModerationRepo.js';
import { InMemoryPlayerRepository } from '../repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemorySocialRepository } from '../repositories/inMemory/inMemorySocialRepo.js';

/** Un mercredi : la semaine d'équipe va du lundi 30 novembre au lundi 7 décembre 2026 (UTC). */
const NOW = new Date('2026-12-02T12:00:00.000Z');
const WEEK = { start: '2026-11-30T00:00:00.000Z', end: '2026-12-07T00:00:00.000Z' };
const HOUR_MS = 60 * 60 * 1000;
const TEAM_PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const TEAM_PNG_DATA_URL = `data:image/png;base64,${TEAM_PNG_1PX}`;

/** Liste blanche des champs d'un joueur dans les réponses d'équipe (ordre alphabétique). */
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
/** Aucune donnée de position ne doit sortir d'une route d'équipe. */
const GPS = /coordinates|latitude|longitude|recording|track/;

const UNAUTHENTICATED = { error: 'Authentification requise' };
const NO_TEAM = { code: 'NO_TEAM', error: 'Tu ne fais partie d’aucune équipe.' };
const NOT_CAPTAIN = { code: 'NOT_CAPTAIN', error: 'Action réservée au capitaine.' };
const ALREADY_IN_TEAM = { code: 'ALREADY_IN_TEAM', error: 'Tu fais déjà partie d’une équipe.' };
const PRIVATE_ACCOUNT = {
  code: 'PRIVATE_ACCOUNT',
  error: 'Ce compte est privé : seuls ses amis réciproques peuvent l’inviter.',
};
const ALREADY_MEMBER = { code: 'ALREADY_MEMBER', error: 'Ce joueur fait déjà partie de ton équipe.' };
const TEAM_FULL = { code: 'TEAM_FULL', error: 'L’équipe est complète (20 membres au plus).' };
const ALREADY_INVITED = {
  code: 'ALREADY_INVITED',
  error: 'Ce joueur a déjà une invitation en attente de ton équipe.',
};
const TOO_MANY_INVITATIONS = {
  code: 'TOO_MANY_INVITATIONS',
  error: 'Ton équipe a déjà 20 invitations en attente.',
};
const PLAYER_NOT_FOUND = { error: 'Joueur introuvable.' };
const INVITATION_NOT_FOUND = { error: 'Invitation introuvable.' };
const INVALID_PLAYER = { error: 'Identifiant du joueur invalide.' };
const INVALID_INVITATION = { error: 'Identifiant d’invitation invalide.' };
const INVALID_TEAM = { error: 'Nom d’équipe (3 à 40 caractères) ou sport invalide.' };
const INVALID_SPORT = { error: 'Sport invalide.' };
const INVALID_SEARCH = { error: 'La recherche doit contenir de 2 à 40 caractères.' };

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

interface PlayerBody {
  id: string;
  username: string;
}

interface MyTeamBody {
  id: string;
  name: string;
  avatarUrl?: string | null;
  nameEditableAt?: string | null;
  avatarEditableAt?: string | null;
  myRole: string;
  sport: { current: string; next: { sport: string; startsAt: string } | null };
  members: { player: PlayerBody; role: string; joinedAt: string; isMe: boolean }[];
}

interface LeaderboardBody {
  week: { start: string; end: string };
  sport: string;
  entries: { rank: number; isMe: boolean; player: PlayerBody; role: string; distanceMeters: number; activityCount: number }[];
  unranked: { player: PlayerBody; role: string }[];
}

interface ReceivedInvitationBody {
  id: string;
  createdAt: string;
  team: { id: string; name: string; avatarUrl: string | null; memberCount: number; sport: string };
  inviter: PlayerBody;
}

/** Statut, `Cache-Control: no-store` et, si donné, le corps exact (ordre des clés compris). */
function expectReply(response: LightMyRequestResponse, status: number, body?: object): void {
  expect(response.statusCode, response.body).toBe(status);
  expect(response.headers['cache-control']).toBe('no-store');
  if (body !== undefined) expect(response.body).toBe(JSON.stringify(body));
}

describe('équipes, invitations et classement hebdomadaire (HTTP, dépôts en mémoire)', () => {
  let app: FastifyInstance;
  let players: InMemoryPlayerRepository;
  let activities: InMemoryActivityRepository;
  let social: InMemorySocialRepository;
  let moderation: InMemoryModerationRepository;
  let clock: Date;
  let counter = 0;

  beforeEach(async () => {
    players = new InMemoryPlayerRepository();
    activities = new InMemoryActivityRepository();
    social = new InMemorySocialRepository(players, activities);
    moderation = new InMemoryModerationRepository(players, social);
    clock = NOW;
    app = await buildTestApp({
      playerRepo: players,
      activityRepo: activities,
      socialRepo: social,
      moderationRepo: moderation,
      teamClock: () => clock,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  /** Joueur créé directement dans le dépôt (sans le coût du hachage de l'inscription). */
  async function newPlayer(username?: string): Promise<TestSession> {
    counter += 1;
    const player = await players.create({
      username: username ?? `equipier_${counter}`,
      email: `equipier${counter}@example.com`,
      passwordHash: null,
      auth0Sub: null,
    });
    const token = app.jwt.sign({ sub: player.id });
    return { token, playerId: player.id, headers: { authorization: `Bearer ${token}` } };
  }

  function send(session: TestSession | null, method: Method, url: string, payload?: object) {
    return app.inject({ method, url, headers: session?.headers, payload });
  }

  async function createTeam(captain: TestSession, name = 'Les Foulées', sport: ActivityType = 'run') {
    const response = await send(captain, 'POST', '/api/teams', { name, sport });
    expectReply(response, 201);
    return response.json<{ team: MyTeamBody }>().team;
  }

  const invite = (captain: TestSession, playerId: string) =>
    send(captain, 'POST', '/api/teams/me/invitations', { playerId });
  const accept = (session: TestSession, invitationId: string) =>
    send(session, 'POST', `/api/teams/invitations/${invitationId}/accept`);
  const decline = (session: TestSession, invitationId: string) =>
    send(session, 'POST', `/api/teams/invitations/${invitationId}/decline`);
  const leave = (session: TestSession) => send(session, 'DELETE', '/api/teams/me/membership');

  async function invitationFor(captain: TestSession, invitee: TestSession): Promise<string> {
    const response = await invite(captain, invitee.playerId);
    expectReply(response, 201);
    return response.json<{ invitation: { id: string } }>().invitation.id;
  }

  async function join(captain: TestSession, member: TestSession): Promise<void> {
    expectReply(await accept(member, await invitationFor(captain, member)), 200);
  }

  async function myTeam(session: TestSession): Promise<MyTeamBody | null> {
    const response = await send(session, 'GET', '/api/teams/me');
    expectReply(response, 200);
    return response.json<{ team: MyTeamBody | null }>().team;
  }

  async function receivedIds(session: TestSession): Promise<string[]> {
    const response = await send(session, 'GET', '/api/teams/invitations');
    expectReply(response, 200);
    return response.json<{ invitations: ReceivedInvitationBody[] }>().invitations.map(({ id }) => id);
  }

  async function befriend(first: TestSession, second: TestSession): Promise<void> {
    await social.follow(first.playerId, second.playerId);
    await social.follow(second.playerId, first.playerId);
  }

  function sanction(session: TestSession, key: SanctionKey): void {
    const { status, suspendedUntil } = sanctionFor(key);
    players.setModerationStatus(session.playerId, status, suspendedUntil);
  }

  function lift(session: TestSession): void {
    players.setModerationStatus(session.playerId, 'active');
  }

  /** Sortie enregistrée telle quelle, tracé compris : il ne doit jamais ressortir. */
  async function addActivity(
    session: TestSession,
    activityType: ActivityType,
    startedAt: string,
    distanceMeters: number,
  ): Promise<void> {
    const start = new Date(startedAt);
    await activities.create({
      id: randomUUID(),
      playerId: session.playerId,
      activityType,
      startedAt: start,
      endedAt: new Date(start.getTime() + HOUR_MS),
      durationSeconds: 3600,
      distanceMeters,
      elevationGainMeters: 0,
      coordinates: [
        [2.35, 48.85],
        [2.36, 48.86],
      ],
      privacyRadiusMeters: 200,
      createdAt: start,
    });
  }

  it('exige une session sur chaque route et ne laisse aucune réponse en cache', async () => {
    const someone = randomUUID();
    const routes: [Method, string][] = [
      ['GET', '/api/teams/me'],
      ['POST', '/api/teams'],
      ['GET', '/api/teams/me/leaderboard'],
      ['PUT', '/api/teams/me/sport'],
      ['GET', '/api/teams/me/invitations'],
      ['POST', '/api/teams/me/invitations'],
      ['DELETE', `/api/teams/me/invitations/${someone}`],
      ['GET', '/api/teams/invitations'],
      ['POST', `/api/teams/invitations/${someone}/accept`],
      ['POST', `/api/teams/invitations/${someone}/decline`],
      ['PUT', '/api/teams/me/captain'],
      ['DELETE', `/api/teams/me/members/${someone}`],
      ['DELETE', '/api/teams/me/membership'],
      ['GET', '/api/teams?search=Club'],
    ];
    const banned = await newPlayer();
    sanction(banned, 'banni');

    for (const [method, url] of routes) {
      expectReply(await send(null, method, url), 401, UNAUTHENTICATED);
      const refused = await send(banned, method, url);
      expectReply(refused, 403);
      expect(refused.json()).toMatchObject({ code: 'ACCOUNT_BANNED' });
    }
  });

  it('crée une équipe dont le créateur devient capitaine, sur le sport de la semaine', async () => {
    const lea = await newPlayer('Lea');
    expectReply(await send(lea, 'GET', '/api/teams/me'), 200, { team: null });

    const invalid = [
      { name: 'ab', sport: 'run' },
      { name: '   ab   ', sport: 'run' },
      { name: 'x'.repeat(41), sport: 'run' },
      { name: `Les${String.fromCharCode(7)}Foulées`, sport: 'run' },
      { name: 'Les Foulées', sport: 'ski' },
      { name: 'Les Foulées' },
      { name: 'Les Foulées', sport: 'run', captainId: lea.playerId },
    ];
    // Un joueur par essai : un corps invalide consomme aussi le débit de 5 créations par heure.
    for (const payload of invalid) {
      expectReply(await send(await newPlayer(), 'POST', '/api/teams', payload), 400, INVALID_TEAM);
    }

    const created = await send(lea, 'POST', '/api/teams', { name: '  Les Foulées  ', sport: 'run' });
    expectReply(created, 201);
    const { team } = created.json<{ team: MyTeamBody }>();
    expect(team).toEqual({
      id: expect.any(String),
      name: 'Les Foulées',
      avatarUrl: null,
      createdAt: NOW.toISOString(),
      myRole: 'captain',
      nameEditableAt: null,
      avatarEditableAt: null,
      maxMembers: 20,
      sport: { current: 'run', next: null },
      // Une nouvelle équipe part de 0 point (#199), ex æquo avec toutes les autres.
      points: 0,
      rank: 1,
      hasOpenDuel: false,
      members: [
        {
          player: expect.objectContaining({ id: lea.playerId, username: 'Lea', accountVisibility: 'public' }),
          role: 'captain',
          joinedAt: NOW.toISOString(),
          isMe: true,
        },
      ],
    });
    expect(Object.keys(team)).toEqual([
      'id',
      'name',
      'avatarUrl',
      'createdAt',
      'myRole',
      'nameEditableAt',
      'avatarEditableAt',
      'maxMembers',
      'sport',
      'points',
      'rank',
      'hasOpenDuel',
      'members',
    ]);
    expect(Object.keys(team.members[0].player).sort()).toEqual(PLAYER_KEYS);
    expect(await myTeam(lea)).toEqual(team);

    expectReply(await send(lea, 'POST', '/api/teams', { name: 'Autre équipe', sport: 'bike' }), 409, ALREADY_IN_TEAM);

    // 40 points de code : une émoticône compte pour un caractère.
    const emoji = await newPlayer();
    expectReply(await send(emoji, 'POST', '/api/teams', { name: '🏃'.repeat(41), sport: 'run' }), 400, INVALID_TEAM);
    expect((await createTeam(emoji, '🏃'.repeat(40))).name).toBe('🏃'.repeat(40));

    // Jeton valide d'un compte qui n'existe plus.
    const ghost = { authorization: `Bearer ${app.jwt.sign({ sub: randomUUID() })}` };
    const orphan = await app.inject({
      method: 'POST',
      url: '/api/teams',
      headers: ghost,
      payload: { name: 'Fantômes', sport: 'run' },
    });
    expectReply(orphan, 401, UNAUTHENTICATED);
  });

  it('répond NO_TEAM hors équipe et réserve les actions du capitaine à celui-ci', async () => {
    const [lea, hugo, sam] = [await newPlayer(), await newPlayer(), await newPlayer()];
    const someone = randomUUID();
    const captainRoutes: [Method, string, object?][] = [
      ['PUT', '/api/teams/me/sport', { sport: 'trail' }],
      ['GET', '/api/teams/me/invitations'],
      ['POST', '/api/teams/me/invitations', { playerId: someone }],
      ['DELETE', `/api/teams/me/invitations/${someone}`],
      ['PUT', '/api/teams/me/captain', { playerId: someone }],
      ['DELETE', `/api/teams/me/members/${someone}`],
    ];
    const memberRoutes: [Method, string][] = [
      ['GET', '/api/teams/me/leaderboard'],
      ['GET', '/api/teams?search=Foul'],
      ['DELETE', '/api/teams/me/membership'],
    ];
    for (const [method, url, payload] of [...captainRoutes, ...memberRoutes]) {
      expectReply(await send(sam, method, url, payload), 404, NO_TEAM);
    }

    await createTeam(lea);
    await join(lea, hugo);
    for (const [method, url, payload] of captainRoutes) {
      expectReply(await send(hugo, method, url, payload), 403, NOT_CAPTAIN);
    }
    expectReply(await send(hugo, 'GET', '/api/teams/me/leaderboard'), 200);
    expectReply(await send(hugo, 'GET', '/api/teams?search=Foul'), 200, { teams: [], hasMore: false });
  });

  it('invite dans l’ordre des contrôles du contrat et notifie l’invité', async () => {
    const lea = await newPlayer('Lea');
    await createTeam(lea);
    const max = await newPlayer('Max');

    for (const payload of [{ playerId: 'abc' }, { playerId: lea.playerId }, {}, { playerId: max.playerId, role: 'captain' }]) {
      expectReply(await send(lea, 'POST', '/api/teams/me/invitations', payload), 400, INVALID_PLAYER);
    }
    expectReply(await invite(lea, randomUUID()), 404, PLAYER_NOT_FOUND);

    // Comptes sanctionnés : introuvables, sauf une suspension échue.
    const sanctioned = await accountsBySanction(async (key) => {
      const session = await newPlayer(`sanction_${key}`);
      sanction(session, key);
      return session;
    });
    for (const key of HIDDEN_SANCTIONS) {
      expectReply(await invite(lea, sanctioned[key].playerId), 404, PLAYER_NOT_FOUND);
    }
    expectReply(await invite(lea, sanctioned.echue.playerId), 201);

    // Blocage dans un sens ou dans l'autre : même réponse qu'un inconnu.
    const [blockedByLea, blockingLea] = [await newPlayer(), await newPlayer()];
    await moderation.block(lea.playerId, blockedByLea.playerId);
    await moderation.block(blockingLea.playerId, lea.playerId);
    expectReply(await invite(lea, blockedByLea.playerId), 404, PLAYER_NOT_FOUND);
    expectReply(await invite(lea, blockingLea.playerId), 404, PLAYER_NOT_FOUND);

    // Compte privé : seulement entre amis réciproques.
    const zoe = await newPlayer('Zoe');
    await players.updateAccountVisibility(zoe.playerId, 'private');
    expectReply(await invite(lea, zoe.playerId), 403, PRIVATE_ACCOUNT);
    await social.follow(lea.playerId, zoe.playerId);
    expectReply(await invite(lea, zoe.playerId), 403, PRIVATE_ACCOUNT);
    await social.follow(zoe.playerId, lea.playerId);
    expectReply(await invite(lea, zoe.playerId), 201);

    // Identifiant en majuscules : converti, comme tous les identifiants renvoyés.
    const created = await invite(lea, max.playerId.toUpperCase());
    expectReply(created, 201);
    const { invitation } = created.json<{ invitation: { id: string; player: PlayerBody } }>();
    expect(invitation).toEqual({
      id: expect.any(String),
      createdAt: NOW.toISOString(),
      player: expect.objectContaining({ id: max.playerId, username: 'Max' }),
    });
    expect(Object.keys(invitation.player).sort()).toEqual(PLAYER_KEYS);
    expectReply(await invite(lea, max.playerId), 409, ALREADY_INVITED);

    // Notification sans auteur, envoyée une fois, avec le seul nom d'équipe.
    const inbox = await send(max, 'GET', '/api/notifications');
    expect(inbox.json().notifications).toEqual([
      {
        id: expect.any(String),
        createdAt: expect.any(String),
        read: false,
        type: 'team_invitation',
        data: { invitationId: invitation.id, teamName: 'Les Foulées' },
      },
    ]);

    expectReply(await accept(max, invitation.id), 200);
    expectReply(await invite(lea, max.playerId), 409, ALREADY_MEMBER);

    // Un joueur d'une autre équipe peut être invité ; il n'entre qu'après l'avoir quittée.
    const sam = await newPlayer('Sam');
    await createTeam(sam, 'Club des Rapides', 'bike');
    const forSam = await invitationFor(lea, sam);
    expectReply(await accept(sam, forSam), 409, ALREADY_IN_TEAM);
    expectReply(await leave(sam), 204);
    expectReply(await accept(sam, forSam), 200);
  });

  it('plafonne une équipe à 20 membres non sanctionnés et 20 invitations en attente', async () => {
    const lea = await newPlayer();
    await createTeam(lea);
    const members: TestSession[] = [];
    for (let index = 0; index < 18; index += 1) {
      const member = await newPlayer();
      await join(lea, member);
      members.push(member);
    }
    const [late, later, latest] = [await newPlayer(), await newPlayer(), await newPlayer()];
    const forLate = await invitationFor(lea, late);
    const forLater = await invitationFor(lea, later);
    expectReply(await accept(late, forLate), 200);

    // 20 membres : ni invitation, ni acceptation de plus.
    expectReply(await accept(later, forLater), 409, TEAM_FULL);
    expectReply(await invite(lea, latest.playerId), 409, TEAM_FULL);

    // Un membre sanctionné ne prend pas de place.
    sanction(members[0], 'banni');
    expectReply(await accept(later, forLater), 200);
    expectReply(await invite(lea, latest.playerId), 409, TEAM_FULL);

    // Invitations en attente : 20 au plus, invités sanctionnés compris.
    const sam = await newPlayer();
    await createTeam(sam, 'Club des Rapides');
    const invitees: TestSession[] = [];
    for (let index = 0; index < 20; index += 1) {
      const invitee = await newPlayer();
      await invitationFor(sam, invitee);
      invitees.push(invitee);
    }
    const extra = await newPlayer();
    expectReply(await invite(sam, extra.playerId), 409, TOO_MANY_INVITATIONS);
    sanction(invitees[3], 'sans_fin');
    const sent = await send(sam, 'GET', '/api/teams/me/invitations');
    expectReply(sent, 200);
    const listed = sent.json<{ invitations: { id: string; player: PlayerBody }[] }>().invitations;
    expect(listed).toHaveLength(19);
    expect(listed.map(({ player }) => player.id)).not.toContain(invitees[3].playerId);
    expectReply(await invite(sam, extra.playerId), 409, TOO_MANY_INVITATIONS);

    expectReply(await send(sam, 'DELETE', `/api/teams/me/invitations/${listed[0].id}`), 204);
    expectReply(await invite(sam, extra.playerId), 201);
  });

  it('liste les invitations reçues, les refuse et les annule, avec des 404 uniformes', async () => {
    const [lea, sam, ana, max] = [await newPlayer('Lea'), await newPlayer('Sam'), await newPlayer('Ana'), await newPlayer('Max')];
    await createTeam(lea, 'Les Foulées', 'run');
    const rapides = await createTeam(sam, 'Club des Rapides', 'bike');
    await createTeam(ana, 'Les Nageurs', 'swim');

    // Sans équipe, Max reçoit ses invitations, la plus récente en premier.
    clock = new Date(NOW.getTime() + 1_000);
    const first = await invitationFor(lea, max);
    clock = new Date(NOW.getTime() + 2_000);
    const second = await invitationFor(sam, max);
    clock = new Date(NOW.getTime() + 3_000);
    const third = await invitationFor(ana, max);
    expect(await receivedIds(max)).toEqual([third, second, first]);

    const box = await send(max, 'GET', '/api/teams/invitations');
    const received = box.json<{ invitations: ReceivedInvitationBody[] }>().invitations;
    expect(received[1]).toEqual({
      id: second,
      createdAt: new Date(NOW.getTime() + 2_000).toISOString(),
      team: { id: rapides.id, name: 'Club des Rapides', avatarUrl: null, memberCount: 1, sport: 'bike' },
      inviter: expect.objectContaining({ id: sam.playerId, username: 'Sam' }),
    });
    expect(Object.keys(received[1].inviter).sort()).toEqual(PLAYER_KEYS);

    // Auteur bloqué (dans un sens ou l'autre) ou sanctionné : invitation introuvable.
    await moderation.block(max.playerId, ana.playerId);
    sanction(sam, 'demain');
    expect(await receivedIds(max)).toEqual([first]);
    expectReply(await accept(max, third), 404, INVITATION_NOT_FOUND);
    expectReply(await decline(max, second), 404, INVITATION_NOT_FOUND);
    await moderation.unblock(max.playerId, ana.playerId);
    await moderation.block(ana.playerId, max.playerId);
    expect(await receivedIds(max)).toEqual([first]);
    await moderation.unblock(ana.playerId, max.playerId);
    lift(sam);
    expect(await receivedIds(max)).toEqual([third, second, first]);

    // Refus.
    expectReply(await decline(max, 'abc'), 400, INVALID_INVITATION);
    expectReply(await decline(lea, first), 404, INVITATION_NOT_FOUND);
    expectReply(await decline(max, randomUUID()), 404, INVITATION_NOT_FOUND);
    expectReply(await decline(max, second), 204);
    expectReply(await decline(max, second), 404, INVITATION_NOT_FOUND);
    expectReply(await accept(max, second), 404, INVITATION_NOT_FOUND);

    // Annulation par le capitaine.
    expectReply(await send(lea, 'DELETE', '/api/teams/me/invitations/abc'), 400, INVALID_INVITATION);
    expectReply(await send(lea, 'DELETE', `/api/teams/me/invitations/${third}`), 404, INVITATION_NOT_FOUND);
    const sent = await send(lea, 'GET', '/api/teams/me/invitations');
    expect(sent.json<{ invitations: { id: string }[] }>().invitations.map(({ id }) => id)).toEqual([first]);
    expectReply(await send(lea, 'DELETE', `/api/teams/me/invitations/${first}`), 204);
    expectReply(await send(lea, 'DELETE', `/api/teams/me/invitations/${first}`), 404, INVITATION_NOT_FOUND);
    expectReply(await accept(max, first), 404, INVITATION_NOT_FOUND);
    expect(await receivedIds(max)).toEqual([third]);

    // Équipe fermée au départ de son dernier membre : invitation annulée.
    expectReply(await leave(ana), 204);
    expect(await receivedIds(max)).toEqual([]);
    expectReply(await accept(max, third), 404, INVITATION_NOT_FOUND);
  });

  it('une acceptation donne une seule équipe et annule les autres invitations, même simultanées', async () => {
    const [lea, sam, max, hugo] = [await newPlayer('Lea'), await newPlayer('Sam'), await newPlayer('Max'), await newPlayer('hugo')];
    await createTeam(lea, 'Les Foulées');
    await createTeam(sam, 'Club des Rapides', 'bike');
    await join(lea, hugo);

    const fromLea = await invitationFor(lea, max);
    const fromSam = await invitationFor(sam, max);
    const answers = await Promise.all([accept(max, fromLea), accept(max, fromSam)]);
    const winner = answers.find((answer) => answer.statusCode === 200);
    const loser = answers.find((answer) => answer.statusCode !== 200);
    expect(winner).toBeDefined();
    // Le perdant apprend qu'il a déjà une équipe, même si la gagnante a annulé son invitation.
    if (!loser) throw new Error('Une seule des deux acceptations doit réussir');
    expectReply(loser, 409, ALREADY_IN_TEAM);

    const team = await myTeam(max);
    expect(winner?.json()).toEqual({ team });
    expect(team?.myRole).toBe('member');
    expect(await receivedIds(max)).toEqual([]);

    // Rejouée après coup, l'invitation annulée répond toujours 409 à l'acceptation et 404 au refus.
    const lostInvitation = loser === answers[0] ? fromLea : fromSam;
    expectReply(await accept(max, lostInvitation), 409, ALREADY_IN_TEAM);
    expectReply(await decline(max, lostInvitation), 404, INVITATION_NOT_FOUND);

    // Une seule des deux équipes compte Max parmi ses membres.
    const rosters = await Promise.all([myTeam(lea), myTeam(sam)]);
    const withMax = rosters.filter((roster) => roster?.members.some(({ player }) => player.id === max.playerId));
    expect(withMax).toHaveLength(1);

    // Vue de l'arrivant chez Lea : capitaine en tête, puis par pseudo sans tenir compte de la casse.
    if (team?.name === 'Les Foulées') {
      expect(team.members.map(({ player }) => player.username)).toEqual(['Lea', 'hugo', 'Max']);
      expect(team.members.map(({ isMe }) => isMe)).toEqual([false, false, true]);
    }
  });

  it('transmet le rôle, retire un membre, fait succéder le plus ancien membre visible et ferme l’équipe', async () => {
    const [lea, hugo, ines, zoe, max] = [
      await newPlayer('Lea'),
      await newPlayer('Hugo'),
      await newPlayer('Ines'),
      await newPlayer('Zoe'),
      await newPlayer('Max'),
    ];
    await createTeam(lea);
    clock = new Date(NOW.getTime() + HOUR_MS);
    await join(lea, hugo);
    clock = new Date(NOW.getTime() + 2 * HOUR_MS);
    await join(lea, ines);
    clock = new Date(NOW.getTime() + 3 * HOUR_MS);
    await join(lea, zoe);
    const outsider = await newPlayer();
    const transfer = (to: string) => send(lea, 'PUT', '/api/teams/me/captain', { playerId: to });
    const remove = (captain: TestSession, member: string) =>
      send(captain, 'DELETE', `/api/teams/me/members/${member}`);

    // Transfert et retrait : mêmes contrôles.
    expectReply(await transfer(lea.playerId), 400, INVALID_PLAYER);
    expectReply(await transfer('abc'), 400, INVALID_PLAYER);
    expectReply(await remove(lea, lea.playerId), 400, INVALID_PLAYER);
    expectReply(await remove(lea, 'abc'), 400, INVALID_PLAYER);
    for (const target of [outsider.playerId, randomUUID()]) {
      expectReply(await transfer(target), 404, PLAYER_NOT_FOUND);
      expectReply(await remove(lea, target), 404, PLAYER_NOT_FOUND);
    }
    await moderation.block(zoe.playerId, lea.playerId);
    expectReply(await transfer(zoe.playerId), 404, PLAYER_NOT_FOUND);
    expectReply(await remove(lea, zoe.playerId), 404, PLAYER_NOT_FOUND);
    await moderation.unblock(zoe.playerId, lea.playerId);
    sanction(ines, 'sans_fin');
    expectReply(await transfer(ines.playerId), 404, PLAYER_NOT_FOUND);
    expectReply(await remove(lea, ines.playerId), 404, PLAYER_NOT_FOUND);
    lift(ines);

    expectReply(await transfer(hugo.playerId), 204);
    expect((await myTeam(lea))?.myRole).toBe('member');
    expect((await myTeam(hugo))?.members[0]).toMatchObject({ player: { id: hugo.playerId }, role: 'captain', isMe: true });
    expectReply(await send(lea, 'PUT', '/api/teams/me/sport', { sport: 'trail' }), 403, NOT_CAPTAIN);

    expectReply(await remove(hugo, zoe.playerId), 204);
    expect(await myTeam(zoe)).toBeNull();
    expectReply(await remove(hugo, zoe.playerId), 404, PLAYER_NOT_FOUND);

    // Départ du capitaine : Lea, la plus ancienne, est sanctionnée ; Ines prend le rôle.
    sanction(lea, 'demain');
    expectReply(await leave(hugo), 204);
    expect((await myTeam(ines))?.myRole).toBe('captain');
    lift(lea);
    expect((await myTeam(lea))?.myRole).toBe('member');

    // Puis Lea, seule restante, hérite du rôle, invite, et ferme l'équipe en partant.
    expectReply(await leave(ines), 204);
    expect((await myTeam(lea))?.myRole).toBe('captain');
    await invitationFor(lea, max);
    expectReply(await leave(lea), 204);
    expect(await myTeam(lea)).toBeNull();
    expectReply(await leave(lea), 404, NO_TEAM);
    expect(await receivedIds(max)).toEqual([]);

    // Une équipe fermée n'est plus proposée comme adversaire.
    await createTeam(outsider, 'Les Autres');
    expectReply(await send(outsider, 'GET', '/api/teams?search=Foul'), 200, { teams: [], hasMore: false });
  });

  it('classe la semaine en cours sur le sport de l’équipe, sans révéler de distance privée', async () => {
    const [lea, hugo, ines, zoe, bob, eve, max] = [
      await newPlayer('Lea'),
      await newPlayer('hugo'),
      await newPlayer('Ines'),
      await newPlayer('Zoe'),
      await newPlayer('Bob'),
      await newPlayer('Eve'),
      await newPlayer('Max'),
    ];
    await createTeam(lea, 'Les Foulées', 'run');
    for (const member of [hugo, ines, zoe, bob, eve, max]) await join(lea, member);
    await players.updateAccountVisibility(zoe.playerId, 'private');
    await befriend(lea, zoe);
    await moderation.block(bob.playerId, hugo.playerId);
    sanction(eve, 'banni');

    // Arrivés mercredi, ils comptent pour toute la semaine, dès lundi 00:00 UTC.
    await addActivity(lea, 'run', WEEK.start, 5_000);
    await addActivity(lea, 'run', '2026-11-30T18:00:00.000Z', 7_000.4);
    await addActivity(hugo, 'run', '2026-12-01T07:00:00.000Z', 12_000);
    await addActivity(ines, 'run', '2026-12-02T06:00:00.000Z', 3_000);
    await addActivity(ines, 'bike', '2026-12-02T08:00:00.000Z', 20_000);
    await addActivity(ines, 'run', '2026-11-29T23:59:59.999Z', 50_000);
    await addActivity(ines, 'run', WEEK.end, 50_000);
    await addActivity(zoe, 'run', '2026-12-01T19:00:00.000Z', 20_000);
    await addActivity(bob, 'run', '2026-12-01T20:00:00.000Z', 1_000);
    await addActivity(eve, 'run', '2026-12-01T21:00:00.000Z', 100_000);

    const seenByHugo = await send(hugo, 'GET', '/api/teams/me/leaderboard');
    expectReply(seenByHugo, 200);
    expect(seenByHugo.body).not.toMatch(GPS);
    const board = seenByHugo.json<LeaderboardBody>();
    expect(Object.keys(board)).toEqual(['week', 'sport', 'entries', 'unranked']);
    expect(board.week).toEqual(WEEK);
    expect(board.sport).toBe('run');
    expect(
      board.entries.map(({ rank, isMe, player, role, distanceMeters, activityCount }) => [
        rank,
        player.username,
        isMe,
        role,
        distanceMeters,
        activityCount,
      ]),
    ).toEqual([
      [1, 'hugo', true, 'member', 12_000, 1],
      [1, 'Lea', false, 'captain', 12_000, 2],
      [3, 'Ines', false, 'member', 3_000, 1],
      [4, 'Max', false, 'member', 0, 0],
    ]);
    expect(Object.keys(board.entries[0].player).sort()).toEqual(PLAYER_KEYS);
    // « Distance privée » : ni rang, ni distance, ni nombre de sorties.
    expect(board.unranked).toEqual([{ player: expect.objectContaining({ id: zoe.playerId }), role: 'member' }]);
    expect(Object.keys(board.unranked[0])).toEqual(['player', 'role']);

    // Amie réciproque de Zoe et sans blocage avec Bob, Lea voit leurs distances.
    const seenByLea = (await send(lea, 'GET', '/api/teams/me/leaderboard')).json<LeaderboardBody>();
    expect(seenByLea.entries.map(({ rank, player, distanceMeters }) => [rank, player.username, distanceMeters])).toEqual([
      [1, 'Zoe', 20_000],
      [2, 'hugo', 12_000],
      [2, 'Lea', 12_000],
      [4, 'Ines', 3_000],
      [5, 'Bob', 1_000],
      [6, 'Max', 0],
    ]);
    expect(seenByLea.unranked).toEqual([]);

    // Bob ne voit pas Hugo (blocage dans l'autre sens) ; Zoe voit sa propre distance.
    const seenByBob = (await send(bob, 'GET', '/api/teams/me/leaderboard')).json<LeaderboardBody>();
    expect(seenByBob.entries.map(({ player }) => player.username)).toEqual(['Lea', 'Ines', 'Bob', 'Max']);
    expect(seenByBob.unranked.map(({ player }) => player.username)).toEqual(['Zoe']);
    const seenByZoe = (await send(zoe, 'GET', '/api/teams/me/leaderboard')).json<LeaderboardBody>();
    expect(seenByZoe.entries[0]).toMatchObject({ rank: 1, isMe: true, distanceMeters: 20_000 });

    // Membres vus par Hugo : sans Bob ni Eve, aucune distance.
    const team = await send(hugo, 'GET', '/api/teams/me');
    expect(team.body).not.toMatch(GPS);
    expect(team.body).not.toMatch(/distance/i);
    expect(team.json<{ team: MyTeamBody }>().team.members.map(({ player }) => player.username)).toEqual([
      'Lea',
      'hugo',
      'Ines',
      'Max',
      'Zoe',
    ]);
  });

  it('programme le sport au lundi suivant, garde le dernier choix et l’annule en revenant au sport en cours', async () => {
    const lea = await newPlayer();
    await createTeam(lea, 'Les Foulées', 'run');
    const choose = (sport: unknown) => send(lea, 'PUT', '/api/teams/me/sport', { sport });

    for (const payload of [{ sport: 'ski' }, {}, { sport: 'trail', week: 'next' }]) {
      expectReply(await send(lea, 'PUT', '/api/teams/me/sport', payload), 400, INVALID_SPORT);
    }
    expectReply(await choose('trail'), 200, { sport: { current: 'run', next: { sport: 'trail', startsAt: WEEK.end } } });
    expectReply(await choose('swim'), 200, { sport: { current: 'run', next: { sport: 'swim', startsAt: WEEK.end } } });
    expect((await myTeam(lea))?.sport).toEqual({ current: 'run', next: { sport: 'swim', startsAt: WEEK.end } });
    expectReply(await choose('run'), 200, { sport: { current: 'run', next: null } });
    expectReply(await choose('bike'), 200, { sport: { current: 'run', next: { sport: 'bike', startsAt: WEEK.end } } });

    // Le lundi suivant, le vélo devient le sport de la semaine et du classement.
    await addActivity(lea, 'run', '2026-12-07T07:00:00.000Z', 10_000);
    await addActivity(lea, 'bike', '2026-12-07T08:00:00.000Z', 30_000);
    clock = new Date(WEEK.end);
    expect((await myTeam(lea))?.sport).toEqual({ current: 'bike', next: null });
    const board = (await send(lea, 'GET', '/api/teams/me/leaderboard')).json<LeaderboardBody>();
    expect(board.week).toEqual({ start: WEEK.end, end: '2026-12-14T00:00:00.000Z' });
    expect(board.sport).toBe('bike');
    expect(board.entries[0]).toMatchObject({ distanceMeters: 30_000, activityCount: 1 });
  });

  it('cherche un adversaire par nom, sans sa propre équipe ni les équipes fermées ou bloquées', async () => {
    const [lea, hugo] = [await newPlayer('Lea'), await newPlayer('Hugo')];
    await createTeam(lea, 'Les Foulées', 'run');
    await join(lea, hugo);
    const search = (session: TestSession, text: string) =>
      send(session, 'GET', `/api/teams?search=${encodeURIComponent(text)}`);

    for (const text of ['a', '   a   ', 'x'.repeat(41)]) {
      expectReply(await search(lea, text), 400, INVALID_SEARCH);
    }

    const captainOf = async (name: string, sport: ActivityType = 'run') => {
      const captain = await newPlayer();
      const team = await createTeam(captain, name, sport);
      return { captain, team };
    };
    const rapides = await captainOf('Club des Rapides', 'bike');
    const sanctionedMember = await newPlayer();
    await join(rapides.captain, sanctionedMember);
    sanction(sanctionedMember, 'banni');
    const dimanche = await captainOf('club du dimanche');
    await join(dimanche.captain, await newPlayer());
    const percent = await captainOf('100% Club');
    const underscore = await captainOf('Club_Nord');
    await captainOf('ClubXNord');
    const blocked = await captainOf('Club bloqué');
    const blocker = await newPlayer();
    await join(blocked.captain, blocker);
    await moderation.block(blocker.playerId, hugo.playerId);
    const closed = await captainOf('Club fermé');
    expectReply(await leave(closed.captain), 204);

    const browse = await send(lea, 'GET', '/api/teams?sort=members');
    expectReply(browse, 200);
    expect(browse.json().teams.map(({ name }: { name: string }) => name)).toEqual([
      'club du dimanche', '100% Club', 'Club des Rapides', 'Club_Nord', 'ClubXNord',
    ]);

    const names = async (session: TestSession, text: string) => {
      const response = await search(session, text);
      expectReply(response, 200);
      return response.json<{ teams: { name: string }[] }>().teams.map(({ name }) => name);
    };
    expect(await names(lea, '  club  ')).toEqual([
      '100% Club',
      'Club des Rapides',
      'club du dimanche',
      'Club_Nord',
      'ClubXNord',
    ]);
    expect(await names(lea, '100%')).toEqual(['100% Club']);
    expect(await names(lea, 'Club_N')).toEqual(['Club_Nord']);
    expect(await names(lea, 'Foul')).toEqual([]);
    expect(await names(dimanche.captain, 'Foul')).toEqual(['Les Foulées']);

    const found = await search(lea, 'CLUB DES');
    expect(found.json()).toEqual({
      teams: [{ id: rapides.team.id, name: 'Club des Rapides', avatarUrl: null, memberCount: 1, sport: 'bike' }],
      hasMore: false,
    });
    expect(found.body).not.toMatch(GPS);

    // Le blocage vaut entre deux membres quelconques, dans les deux sens.
    expect(await names(blocked.captain, 'Foul')).toEqual([]);
    await moderation.unblock(blocker.playerId, hugo.playerId);
    expect(await names(lea, 'bloqué')).toEqual(['Club bloqué']);

    // Dix résultats au plus, par nom puis identifiant.
    for (let index = 1; index <= 11; index += 1) {
      await captainOf(`Équipe ${String(index).padStart(2, '0')}`);
    }
    const limited = await names(percent.captain, 'Équipe');
    expect(limited).toHaveLength(10);
    expect(limited[0]).toBe('Équipe 01');
    expect(limited[9]).toBe('Équipe 10');
    expect((await send(lea, 'GET', '/api/teams?search=Équipe&page=2')).json()).toMatchObject({
      teams: [{ name: 'Équipe 11' }],
      hasMore: false,
    });
    expect(underscore.team.name).toBe('Club_Nord');
  });

  it('affiche le nom de l’équipe sur le profil seulement si le joueur peut le voir', async () => {
    const captain = await newPlayer('Capitaine');
    const visitor = await newPlayer('Visiteur');
    await createTeam(captain, 'Ennemis');

    expect((await send(captain, 'GET', '/api/players/me')).json()).toMatchObject({ teamName: 'Ennemis' });
    const profileUrl = `/api/friends/${captain.playerId}`;
    expect((await send(visitor, 'GET', profileUrl)).json()).toMatchObject({ teamName: 'Ennemis' });

    await players.updateAccountVisibility(captain.playerId, 'private');
    const restricted = await send(visitor, 'GET', profileUrl);
    expect(restricted.json()).toMatchObject({ restricted: true });
    expect(restricted.json()).not.toHaveProperty('teamName');
    expect((await send(visitor, 'PUT', profileUrl)).statusCode).toBe(204);
    expect((await send(captain, 'PUT', `/api/friends/${visitor.playerId}`)).statusCode).toBe(204);
    expect((await send(visitor, 'GET', profileUrl)).json()).toMatchObject({ teamName: 'Ennemis' });
    await moderation.block(captain.playerId, visitor.playerId);
    expect((await send(visitor, 'GET', profileUrl)).statusCode).toBe(404);

    expectReply(await leave(captain), 204);
    expect((await send(captain, 'GET', '/api/players/me')).json()).not.toHaveProperty('teamName');
  });

  it('sert une fiche whitelistée, accessible seulement si les blocages la laissent visible', async () => {
    const [captain, visitor] = [await newPlayer('Capitaine'), await newPlayer('Visiteur')];
    const team = await createTeam(captain, 'Les Sentinelles');

    expectReply(await send(null, 'GET', `/api/teams/${team.id}`), 401, UNAUTHENTICATED);
    const visible = await send(visitor, 'GET', `/api/teams/${team.id}`);
    expectReply(visible, 200);
    expect(visible.json()).toEqual({
      team: {
        id: team.id,
        name: 'Les Sentinelles',
        avatarUrl: null,
        createdAt: NOW.toISOString(),
        memberCount: 1,
        sport: 'run',
        points: 0,
        rank: 1,
        hasOpenDuel: false,
      },
    });
    expect(visible.body).not.toMatch(/members|username|distance|latitude|longitude/i);

    await moderation.block(visitor.playerId, captain.playerId);
    expectReply(await send(visitor, 'GET', `/api/teams/${team.id}`), 404, { error: 'Équipe introuvable.' });
    expectReply(await send(captain, 'GET', `/api/teams/${randomUUID()}`), 404, { error: 'Équipe introuvable.' });
    expectReply(await send(captain, 'GET', '/api/teams/not-a-uuid'), 400, {
      error: 'Identifiant d’équipe invalide.',
    });
  });

  it('masque le nom de l’équipe bloquée sur le profil d’un autre de ses membres', async () => {
    const [captain, member, visitor] = await Promise.all([
      newPlayer('Capitaine'), newPlayer('Membre'), newPlayer('Visiteur'),
    ]);
    await createTeam(captain, 'Les Sentinelles');
    await join(captain, member);
    const profileUrl = `/api/friends/${member.playerId}`;
    expect((await send(visitor, 'GET', profileUrl)).json()).toMatchObject({ teamName: 'Les Sentinelles' });

    await moderation.block(captain.playerId, visitor.playerId);
    const profile = await send(visitor, 'GET', profileUrl);
    expectReply(profile, 200);
    expect(profile.json()).not.toHaveProperty('teamName');
  });

  it('protège la photo, vérifie son contenu et renvoie une URL versionnée', async () => {
    const [captain, member] = [await newPlayer('Capitaine'), await newPlayer('Membre')];
    const team = await createTeam(captain, 'Les Relais');
    await join(captain, member);

    expect((await send(null, 'GET', `/api/teams/${team.id}/avatar`)).statusCode).toBe(401);
    expectReply(await send(captain, 'PUT', '/api/teams/me/avatar', {
      image: 'data:image/png;base64,AAAA',
    }), 400);
    expectReply(await send(captain, 'PUT', '/api/teams/me/avatar', {
      image: `data:image/png;base64,${'A'.repeat(350_000)}`,
    }), 400);
    expectReply(await send(captain, 'GET', `/api/teams/${team.id}/avatar`), 404, {
      error: 'Photo d’équipe introuvable.',
    });

    const saved = await send(captain, 'PUT', '/api/teams/me/avatar', { image: TEAM_PNG_DATA_URL });
    expect(saved.statusCode, saved.body).toBe(200);
    const avatarUrl = saved.json<{ team: { avatarUrl: string } }>().team.avatarUrl;
    expect(avatarUrl).toMatch(new RegExp(`^/api/teams/${team.id}/avatar\\?v=\\d+$`));

    const image = await send(member, 'GET', avatarUrl);
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.headers['cache-control']).toBe('no-store');
    expect(image.headers['x-content-type-options']).toBe('nosniff');
    expect(image.headers['content-security-policy']).toBe("default-src 'none'");
    expect(image.rawPayload.equals(Buffer.from(TEAM_PNG_1PX, 'base64'))).toBe(true);

    const targetCaptain = await newPlayer('Cible');
    const target = await createTeam(targetCaptain, 'Les Cibles');
    const targetPhoto = await send(targetCaptain, 'PUT', '/api/teams/me/avatar', { image: TEAM_PNG_DATA_URL });
    const targetAvatarUrl = targetPhoto.json<{ team: { avatarUrl: string } }>().team.avatarUrl;
    await moderation.block(member.playerId, targetCaptain.playerId);
    expectReply(await send(member, 'GET', `/api/teams/${target.id}`), 404, { error: 'Équipe introuvable.' });
    expectReply(await send(member, 'GET', targetAvatarUrl), 404, { error: 'Photo d’équipe introuvable.' });
  });

  it('réserve les modifications au capitaine et applique les délais de nom et de photo séparément', async () => {
    const [captain, member] = [await newPlayer('Capitaine'), await newPlayer('Membre')];
    await createTeam(captain, 'Les Foulées');
    await join(captain, member);

    expectReply(await send(member, 'PUT', '/api/teams/me/name', { name: 'Les Relais' }), 403, NOT_CAPTAIN);
    expectReply(await send(captain, 'PUT', '/api/teams/me/name', { name: 'ab' }), 400, INVALID_TEAM);

    const renamed = await send(captain, 'PUT', '/api/teams/me/name', { name: 'Les Accélérés' });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().team).toMatchObject({
      name: 'Les Accélérés',
      nameEditableAt: '2026-12-09T12:00:00.000Z',
      avatarEditableAt: null,
    });

    clock = new Date('2026-12-02T12:00:00.001Z');
    const nameCooldown = await send(captain, 'PUT', '/api/teams/me/name', { name: 'Les Relais' });
    expect(nameCooldown.statusCode).toBe(409);
    expect(nameCooldown.json()).toMatchObject({
      code: 'TEAM_PROFILE_COOLDOWN',
      field: 'name',
      availableAt: '2026-12-09T12:00:00.000Z',
    });

    // La modification de la photo reste disponible malgré le délai du nom.
    const withPhoto = await send(captain, 'PUT', '/api/teams/me/avatar', { image: TEAM_PNG_DATA_URL });
    expect(withPhoto.statusCode).toBe(200);
    expect(withPhoto.json().team).toMatchObject({
      name: 'Les Accélérés',
      avatarEditableAt: '2026-12-09T12:00:00.001Z',
    });
    const removeTooSoon = await send(captain, 'DELETE', '/api/teams/me/avatar');
    expect(removeTooSoon.statusCode).toBe(409);
    expect(removeTooSoon.json()).toMatchObject({ field: 'avatar', availableAt: '2026-12-09T12:00:00.001Z' });

    clock = new Date('2026-12-09T12:00:00.001Z');
    const removed = await send(captain, 'DELETE', '/api/teams/me/avatar');
    expect(removed.statusCode).toBe(200);
    expect(removed.json().team).toMatchObject({
      avatarUrl: null,
      avatarEditableAt: '2026-12-16T12:00:00.001Z',
    });
  });

  it('garde la fiche historique d’une équipe fermée sans autoriser sa modification', async () => {
    const [captain, visitor] = [await newPlayer('Capitaine'), await newPlayer('Visiteur')];
    const team = await createTeam(captain, 'Les Anciens');
    expectReply(await leave(captain), 204);

    expect((await send(visitor, 'GET', `/api/teams/${team.id}`)).json()).toMatchObject({
      team: { id: team.id, name: 'Les Anciens', memberCount: 0 },
    });
    expectReply(await send(captain, 'PUT', '/api/teams/me/name', { name: 'Les Nouveaux' }), 404, NO_TEAM);
  });

  it('limite le débit par joueur et par route, avec un 429 non mis en cache', async () => {
    const [lea, sam] = [await newPlayer(), await newPlayer()];
    await createTeam(lea);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      expectReply(await send(lea, 'POST', '/api/teams', { name: 'Encore', sport: 'run' }), 409, ALREADY_IN_TEAM);
    }
    const limited = await send(lea, 'POST', '/api/teams', { name: 'Encore', sport: 'run' });
    expectReply(limited, 429);
    expect(limited.headers['retry-after']).toBeDefined();

    // Compteur propre à chaque joueur et à chaque route.
    await createTeam(sam, 'Club des Rapides');
    expectReply(await send(lea, 'PUT', '/api/teams/me/sport', { sport: 'trail' }), 200);
  });
});
