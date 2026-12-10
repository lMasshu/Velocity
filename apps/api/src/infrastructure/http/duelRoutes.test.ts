import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ActivityType } from '../../core/entities/activity.js';
import { buildTestApp, type TestSession } from '../../test/testApp.js';
import { InMemoryActivityRepository } from '../repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryModerationRepository } from '../repositories/inMemory/inMemoryModerationRepo.js';
import { InMemoryPlayerRepository } from '../repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemorySocialRepository } from '../repositories/inMemory/inMemorySocialRepo.js';

const NOW = new Date('2026-12-02T12:00:00.000Z');
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const later = (ms: number, from = NOW) => new Date(from.getTime() + ms);
const iso = (ms: number, from = NOW) => later(ms, from).toISOString();

/** Aucune donnée de position ne doit sortir d'une route de duel. */
const GPS = /coordinates|latitude|longitude|recording|track/;

const UNAUTHENTICATED = { error: 'Authentification requise' };
const NO_TEAM = { code: 'NO_TEAM', error: 'Tu ne fais partie d’aucune équipe.' };
const NOT_CAPTAIN = { code: 'NOT_CAPTAIN', error: 'Action réservée au capitaine.' };
const NOT_ENOUGH_MEMBERS = {
  code: 'NOT_ENOUGH_MEMBERS',
  error: 'Ton équipe n’a pas assez de membres pour ce nombre de participants.',
};
const TEAM_DUEL_ALREADY_OPEN = { code: 'TEAM_DUEL_ALREADY_OPEN', error: 'Ton équipe a déjà un duel en cours.' };
const OPPONENT_DUEL_ALREADY_OPEN = {
  code: 'OPPONENT_DUEL_ALREADY_OPEN',
  error: 'Cette équipe a déjà un duel en cours.',
};
const DUEL_NOT_PROPOSED = { code: 'DUEL_NOT_PROPOSED', error: 'Ce duel n’attend plus de réponse.' };
const DUEL_NOT_PREPARING = { code: 'DUEL_NOT_PREPARING', error: 'Ce duel n’est pas en préparation.' };
const SELECTION_TOO_LARGE = {
  code: 'SELECTION_TOO_LARGE',
  error: 'La sélection dépasse le nombre de participants du duel.',
};
const NOT_SELECTED = { code: 'NOT_SELECTED', error: 'Tu ne fais pas partie de la sélection de ce duel.' };
const DUEL_NOT_CANCELLABLE = { code: 'DUEL_NOT_CANCELLABLE', error: 'Ce duel ne peut plus être annulé.' };
const PLAYER_NOT_FOUND = { error: 'Joueur introuvable.' };
const TEAM_NOT_FOUND = { error: 'Équipe introuvable.' };
const DUEL_NOT_FOUND = { error: 'Duel introuvable.' };
const INVALID_DUEL = { error: 'Identifiant du duel invalide.' };
const INVALID_PROPOSAL = { error: 'Équipe, sport ou nombre de participants invalide.' };
const INVALID_ANSWER = { error: 'Réponse invalide.' };
const INVALID_SELECTION = { error: 'Sélection invalide.' };

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

interface PlayerBody {
  id: string;
  username: string;
}

interface DuelBody {
  id: string;
  status: string;
  sport: string;
  participantCount: number;
  createdAt: string;
  pendingUntil: string | null;
  answeredAt: string | null;
  startsAt: string | null;
  competitionEndsAt: string | null;
  syncEndsAt: string | null;
  finishedAt: string | null;
  myTeam: {
    id: string;
    name: string;
    side: string;
    selectedCount: number;
    confirmedCount: number;
    distanceMeters: number | null;
  };
  opponent: {
    id: string;
    name: string;
    avatarUrl: string | null;
    confirmedCount: number;
    distanceMeters: number | null;
  };
  me: { role: string | null; selected: boolean; confirmed: boolean; contributionMeters: number | null };
  result: { winnerTeamId: string | null; draw: boolean } | null;
  lineup?: { player: PlayerBody; confirmed: boolean }[] | null;
  opponentLineup?: { player: PlayerBody | null; alias: string | null; confirmed: boolean }[] | null;
}

interface NotificationBody {
  type: string;
  data?: Record<string, unknown>;
}

/** Statut, `Cache-Control: no-store` et, si donné, le corps exact (ordre des clés compris). */
function expectReply(response: LightMyRequestResponse, status: number, body?: object): void {
  expect(response.statusCode, response.body).toBe(status);
  expect(response.headers['cache-control']).toBe('no-store');
  if (body !== undefined) expect(response.body).toBe(JSON.stringify(body));
}

/** Sélection affichée : pseudo et confirmation, dans l'ordre de la réponse. */
const lineupOf = (duel: DuelBody) =>
  duel.lineup === undefined || duel.lineup === null
    ? duel.lineup
    : duel.lineup.map((entry) => [entry.player.username, entry.confirmed]);

describe('duels entre équipes (HTTP, dépôts en mémoire)', () => {
  let app: FastifyInstance;
  let players: InMemoryPlayerRepository;
  let activities: InMemoryActivityRepository;
  let moderation: InMemoryModerationRepository;
  let clock: Date;
  /** Corps de toutes les réponses des routes de duel, pour les contrôles de confidentialité. */
  let duelBodies: string[];

  beforeEach(async () => {
    players = new InMemoryPlayerRepository();
    activities = new InMemoryActivityRepository();
    const social = new InMemorySocialRepository(players, activities);
    moderation = new InMemoryModerationRepository(players, social);
    clock = NOW;
    duelBodies = [];
    app = await buildTestApp({
      playerRepo: players,
      activityRepo: activities,
      socialRepo: social,
      moderationRepo: moderation,
      teamClock: () => clock,
    });
  });

  afterEach(async () => {
    // Aucune réponse de duel ne contient de position, de tracé ou d'enregistrement.
    for (const body of duelBodies) expect(body).not.toMatch(GPS);
    await app.close();
  });

  /** Joueur créé directement dans le dépôt (sans le coût du hachage de l'inscription). */
  async function newPlayer(username: string): Promise<TestSession> {
    const player = await players.create({
      username,
      email: `${username}@example.com`,
      passwordHash: null,
      auth0Sub: null,
    });
    const token = app.jwt.sign({ sub: player.id });
    return { token, playerId: player.id, headers: { authorization: `Bearer ${token}` } };
  }

  async function send(session: TestSession | null, method: Method, url: string, payload?: object) {
    const response = await app.inject({ method, url, headers: session?.headers, payload });
    if (url.startsWith('/api/duels')) duelBodies.push(response.body);
    return response;
  }

  /** Équipe du capitaine, membres compris (invitations acceptées). */
  async function newTeam(name: string, captain: TestSession, members: TestSession[] = []): Promise<string> {
    const created = await send(captain, 'POST', '/api/teams', { name, sport: 'run' });
    expectReply(created, 201);
    for (const member of members) await join(captain, member);
    return created.json<{ team: { id: string } }>().team.id;
  }

  async function join(captain: TestSession, member: TestSession): Promise<void> {
    const invited = await send(captain, 'POST', '/api/teams/me/invitations', { playerId: member.playerId });
    expectReply(invited, 201);
    const invitationId = invited.json<{ invitation: { id: string } }>().invitation.id;
    expectReply(await send(member, 'POST', `/api/teams/invitations/${invitationId}/accept`), 200);
  }

  const leave = async (player: TestSession) =>
    expectReply(await send(player, 'DELETE', '/api/teams/me/membership'), 204);

  /** Les Foulées (Lea, capitaine, Hugo et Ines) contre le Club des Rapides (Max, capitaine, Zoe et Bob). */
  async function arena() {
    const [lea, hugo, ines, max, zoe, bob] = [
      await newPlayer('lea'),
      await newPlayer('hugo'),
      await newPlayer('ines'),
      await newPlayer('max'),
      await newPlayer('zoe'),
      await newPlayer('bob'),
    ];
    const foulees = await newTeam('Les Foulées', lea, [hugo, ines]);
    const rapides = await newTeam('Club des Rapides', max, [zoe, bob]);
    return { lea, hugo, ines, max, zoe, bob, foulees, rapides };
  }

  const propose = (captain: TestSession, opponentTeamId: string, participantCount = 2, sport: ActivityType = 'run') =>
    send(captain, 'POST', '/api/duels', { opponentTeamId, sport, participantCount });
  const answer = (captain: TestSession, duelId: string, accept: boolean) =>
    send(captain, 'PUT', `/api/duels/${duelId}/answer`, { accept });
  const select = (captain: TestSession, duelId: string, selected: TestSession[]) =>
    send(captain, 'PUT', `/api/duels/${duelId}/selection`, { playerIds: selected.map((player) => player.playerId) });
  const confirm = (player: TestSession, duelId: string) => send(player, 'PUT', `/api/duels/${duelId}/confirmation`);
  const withdraw = (player: TestSession, duelId: string) => send(player, 'DELETE', `/api/duels/${duelId}/confirmation`);
  const cancel = (captain: TestSession, duelId: string) => send(captain, 'DELETE', `/api/duels/${duelId}`);
  const read = (player: TestSession, duelId: string) => send(player, 'GET', `/api/duels/${duelId}`);

  function duelOf(response: LightMyRequestResponse, status = 200): DuelBody {
    expectReply(response, status);
    return response.json<{ duel: DuelBody }>().duel;
  }

  const seen = async (player: TestSession, duelId: string) => duelOf(await read(player, duelId));

  async function proposed(
    captain: TestSession,
    opponentTeamId: string,
    participantCount = 2,
    sport: ActivityType = 'run',
  ): Promise<DuelBody> {
    return duelOf(await propose(captain, opponentTeamId, participantCount, sport), 201);
  }

  /** Duel démarré : Lea (et Hugo) contre Max (et Zoe), chacun confirmé lui-même. */
  async function startedDuel(
    a: Awaited<ReturnType<typeof arena>>,
    participantCount: 1 | 2 = 2,
    sport: ActivityType = 'run',
  ): Promise<DuelBody> {
    const duel = await proposed(a.lea, a.rapides, participantCount, sport);
    expectReply(await answer(a.max, duel.id, true), 200);
    const challengers = [a.lea, a.hugo].slice(0, participantCount);
    const challenged = [a.max, a.zoe].slice(0, participantCount);
    expectReply(await select(a.lea, duel.id, challengers), 200);
    expectReply(await select(a.max, duel.id, challenged), 200);
    let last = duel;
    for (const player of [...challengers, ...challenged]) last = duelOf(await confirm(player, duel.id));
    expect(last.status).toBe('active');
    return last;
  }

  /** Sortie enregistrée telle quelle dans le dépôt : `createdAt` est l'heure de réception par l'API. */
  async function addActivity(
    player: TestSession,
    activity: { startedAt: Date; distanceMeters: number; createdAt?: Date; sport?: ActivityType },
  ): Promise<void> {
    await activities.create({
      id: randomUUID(),
      playerId: player.playerId,
      activityType: activity.sport ?? 'run',
      startedAt: activity.startedAt,
      endedAt: later(HOUR_MS, activity.startedAt),
      durationSeconds: 3600,
      distanceMeters: activity.distanceMeters,
      elevationGainMeters: 0,
      coordinates: [
        [2.35, 48.85],
        [2.36, 48.86],
      ],
      privacyRadiusMeters: 200,
      createdAt: activity.createdAt ?? activity.startedAt,
    });
  }

  async function notificationsOf(player: TestSession, type: string): Promise<NotificationBody[]> {
    const response = await send(player, 'GET', '/api/notifications');
    expect(response.statusCode).toBe(200);
    return response
      .json<{ notifications: NotificationBody[] }>()
      .notifications.filter((notification) => notification.type === type);
  }

  it('exige une session, ne laisse aucune réponse en cache et valide l’URL avant le corps', async () => {
    const lea = await newPlayer('lea');
    const banned = await newPlayer('banni');
    players.setModerationStatus(banned.playerId, 'banned');
    const id = randomUUID();
    const routes: [Method, string, object?][] = [
      ['GET', '/api/duels'],
      ['POST', '/api/duels', { opponentTeamId: randomUUID(), sport: 'run', participantCount: 1 }],
      ['GET', `/api/duels/${id}`],
      ['PUT', `/api/duels/${id}/answer`, { accept: true }],
      ['PUT', `/api/duels/${id}/selection`, { playerIds: [] }],
      ['PUT', `/api/duels/${id}/confirmation`],
      ['DELETE', `/api/duels/${id}/confirmation`],
      ['DELETE', `/api/duels/${id}`],
    ];
    for (const [method, url, payload] of routes) {
      expectReply(await send(null, method, url, payload), 401, UNAUTHENTICATED);
      const sanctioned = await send(banned, method, url, payload);
      expectReply(sanctioned, 403);
      expect(sanctioned.json()).toMatchObject({ code: 'ACCOUNT_BANNED' });
    }

    // Identifiant invalide dans l'URL : il l'emporte sur un corps invalide.
    expectReply(await send(lea, 'GET', '/api/duels/pas-un-duel'), 400, INVALID_DUEL);
    expectReply(await send(lea, 'PUT', '/api/duels/pas-un-duel/answer', { accept: 'oui' }), 400, INVALID_DUEL);
    expectReply(await send(lea, 'PUT', '/api/duels/pas-un-duel/selection', { playerIds: 'x' }), 400, INVALID_DUEL);
    expectReply(await send(lea, 'PUT', '/api/duels/pas-un-duel/confirmation'), 400, INVALID_DUEL);
    expectReply(await send(lea, 'DELETE', '/api/duels/pas-un-duel/confirmation'), 400, INVALID_DUEL);
    expectReply(await send(lea, 'DELETE', '/api/duels/pas-un-duel'), 400, INVALID_DUEL);

    for (const payload of [{ accept: 'oui' }, { accept: true, extra: 1 }, {}]) {
      expectReply(await send(lea, 'PUT', `/api/duels/${id}/answer`, payload), 400, INVALID_ANSWER);
    }
    const twentyOne = Array.from({ length: 21 }, () => randomUUID());
    const upper = randomUUID();
    for (const payload of [
      { playerIds: [upper, upper] },
      { playerIds: [upper, upper.toUpperCase()] },
      { playerIds: twentyOne },
      { playerIds: ['pas-un-joueur'] },
      { playerIds: [], extra: true },
      {},
    ]) {
      expectReply(await send(lea, 'PUT', `/api/duels/${id}/selection`, payload), 400, INVALID_SELECTION);
    }
    for (const payload of [
      { opponentTeamId: 'pas-une-equipe', sport: 'run', participantCount: 1 },
      { opponentTeamId: randomUUID(), sport: 'ski', participantCount: 1 },
      { opponentTeamId: randomUUID(), sport: 'run', participantCount: 0 },
      { opponentTeamId: randomUUID(), sport: 'run', participantCount: 21 },
      { opponentTeamId: randomUUID(), sport: 'run', participantCount: 1.5 },
      { opponentTeamId: randomUUID(), sport: 'run', participantCount: 1, extra: true },
      { sport: 'run', participantCount: 1 },
    ]) {
      expectReply(await send(lea, 'POST', '/api/duels', payload), 400, INVALID_PROPOSAL);
    }
  });

  it('propose un duel : erreurs dans l’ordre du contrat, puis 201 au format du détail et notification', async () => {
    const a = await arena();
    const [sam, solo] = [await newPlayer('sam'), await newPlayer('solo')];
    expectReply(await propose(sam, a.rapides), 404, NO_TEAM);
    expectReply(await propose(a.hugo, a.rapides), 403, NOT_CAPTAIN);
    expectReply(await propose(a.lea, randomUUID()), 404, TEAM_NOT_FOUND);
    expectReply(await propose(a.lea, a.foulees), 404, TEAM_NOT_FOUND);
    const closed = await newTeam('Fermée', solo);
    await leave(solo);
    expectReply(await propose(a.lea, closed), 404, TEAM_NOT_FOUND);

    // Membres visibles du capitaine, lui compris : ni compte sanctionné, ni coéquipier bloqué.
    expectReply(await propose(a.lea, a.rapides, 4), 409, NOT_ENOUGH_MEMBERS);
    players.setModerationStatus(a.ines.playerId, 'suspended', null);
    expectReply(await propose(a.lea, a.rapides, 3), 409, NOT_ENOUGH_MEMBERS);
    players.setModerationStatus(a.ines.playerId, 'active');
    await moderation.block(a.hugo.playerId, a.lea.playerId);
    expectReply(await propose(a.lea, a.rapides, 3), 409, NOT_ENOUGH_MEMBERS);
    await moderation.unblock(a.hugo.playerId, a.lea.playerId);

    const created = await propose(a.lea, a.rapides.toUpperCase(), 3, 'trail');
    const duel = duelOf(created, 201);
    expectReply(created, 201, {
      duel: {
        id: duel.id,
        status: 'proposed',
        sport: 'trail',
        participantCount: 3,
        createdAt: NOW.toISOString(),
        pendingUntil: iso(48 * HOUR_MS),
        answeredAt: null,
        startsAt: null,
        competitionEndsAt: null,
        syncEndsAt: null,
        finishedAt: null,
        myTeam: {
          id: a.foulees,
          name: 'Les Foulées',
          side: 'challenger',
          selectedCount: 0,
          confirmedCount: 0,
          distanceMeters: null,
        },
        opponent: { id: a.rapides, name: 'Club des Rapides', avatarUrl: null, confirmedCount: 0, distanceMeters: null },
        me: { role: 'captain', selected: false, confirmed: false, contributionMeters: null },
        result: null,
        lineup: [],
        opponentLineup: [],
      },
    });

    // Un seul duel engagé par équipe (#199) : Les Foulées, qui ont proposé, ne peuvent ni
    // proposer ni être défiées ; une proposition reçue n'engage pas Le Club des Rapides.
    expectReply(await propose(a.lea, a.rapides, 1), 409, TEAM_DUEL_ALREADY_OPEN);
    expectReply(await propose(a.max, a.foulees, 1), 409, OPPONENT_DUEL_ALREADY_OPEN);
    const nord = await newTeam('Nord', sam);
    expectReply(await propose(sam, a.foulees, 1), 409, OPPONENT_DUEL_ALREADY_OPEN);
    expectReply(await propose(a.lea, nord, 1), 409, TEAM_DUEL_ALREADY_OPEN);
    const fromNord = await proposed(sam, a.rapides, 1);

    const received = await notificationsOf(a.max, 'duel_received');
    expect(received.map((entry) => entry.data)).toEqual(
      expect.arrayContaining([
        { duelId: duel.id, teamName: 'Les Foulées' },
        { duelId: fromNord.id, teamName: 'Nord' },
      ]),
    );
    expect(received).toHaveLength(2);
    expect(await notificationsOf(a.zoe, 'duel_received')).toEqual([]);
  });

  it('un blocage entre deux équipes rend l’adversaire introuvable, à la proposition comme à l’acceptation', async () => {
    const a = await arena();
    const [sam, tom, eve, ana] = [
      await newPlayer('sam'),
      await newPlayer('tom'),
      await newPlayer('eve'),
      await newPlayer('ana'),
    ];
    const nord = await newTeam('Nord', sam, [tom]);
    const sud = await newTeam('Sud', eve, [ana]);

    // Un membre de chaque équipe, dans un sens puis dans l'autre.
    await moderation.block(a.hugo.playerId, tom.playerId);
    expectReply(await propose(a.lea, nord, 1), 404, TEAM_NOT_FOUND);
    expectReply(await propose(sam, a.foulees, 1), 404, TEAM_NOT_FOUND);
    await moderation.block(ana.playerId, a.ines.playerId);
    expectReply(await propose(a.lea, sud, 1), 404, TEAM_NOT_FOUND);

    // Blocage apparu après la proposition : l'acceptation est refusée, pas le refus.
    const duel = await proposed(a.lea, a.rapides, 1);
    await moderation.block(a.zoe.playerId, a.lea.playerId);
    expectReply(await answer(a.max, duel.id, true), 404, TEAM_NOT_FOUND);
    expect((await seen(a.max, duel.id)).status).toBe('proposed');
    expect((await seen(a.zoe, duel.id)).status).toBe('proposed');
    expect(duelOf(await answer(a.max, duel.id, false)).status).toBe('declined');
  });

  it('un duel n’existe que pour ses deux équipes : un tiers reçoit le 404 d’un duel inconnu, un membre le 403 du capitaine', async () => {
    const a = await arena();
    const [outsider, sam] = [await newPlayer('outsider'), await newPlayer('sam')];
    await newTeam('Nord', sam);
    const duel = await proposed(a.lea, a.rapides);

    const actions = (duelId: string): [Method, string, object?][] => [
      ['GET', `/api/duels/${duelId}`],
      ['PUT', `/api/duels/${duelId}/answer`, { accept: true }],
      ['PUT', `/api/duels/${duelId}/selection`, { playerIds: [] }],
      ['PUT', `/api/duels/${duelId}/confirmation`],
      ['DELETE', `/api/duels/${duelId}/confirmation`],
      ['DELETE', `/api/duels/${duelId}`],
    ];
    for (const [method, url, payload] of actions(duel.id)) {
      expectReply(await send(outsider, method, url, payload), 404, DUEL_NOT_FOUND);
      expectReply(await send(sam, method, url, payload), 404, DUEL_NOT_FOUND);
    }
    for (const [method, url, payload] of actions(randomUUID())) {
      expectReply(await send(a.lea, method, url, payload), 404, DUEL_NOT_FOUND);
    }

    // Membre sans le rôle, ou capitaine de l'équipe qui défie pour la réponse.
    expectReply(await answer(a.hugo, duel.id, true), 403, NOT_CAPTAIN);
    expectReply(await answer(a.zoe, duel.id, true), 403, NOT_CAPTAIN);
    expectReply(await answer(a.lea, duel.id, true), 403, NOT_CAPTAIN);
    expectReply(await select(a.hugo, duel.id, []), 403, NOT_CAPTAIN);
    expectReply(await cancel(a.zoe, duel.id), 403, NOT_CAPTAIN);
    expectReply(await confirm(a.hugo, duel.id), 409, DUEL_NOT_PREPARING);
    expectReply(await select(a.lea, duel.id, [a.lea]), 409, DUEL_NOT_PREPARING);

    // Vu de l'équipe défiée, identifiant en majuscules compris.
    const fromZoe = await seen(a.zoe, duel.id.toUpperCase());
    expect(fromZoe.id).toBe(duel.id);
    expect(fromZoe.myTeam).toMatchObject({ id: a.rapides, side: 'challenged' });
    expect(fromZoe.opponent).toMatchObject({ id: a.foulees, name: 'Les Foulées' });
    expect(fromZoe.me).toEqual({ role: 'member', selected: false, confirmed: false, contributionMeters: null });
    expect(fromZoe.lineup).toEqual([]);

    expectReply(await send(outsider, 'GET', '/api/duels'), 200, { duels: [] });
    const listed = await send(a.zoe, 'GET', '/api/duels');
    expectReply(listed, 200);
    const [item] = listed.json<{ duels: DuelBody[] }>().duels;
    expect(item?.id).toBe(duel.id);
    expect(item && 'lineup' in item).toBe(false);
  });

  it('répond au duel : refus, acceptation à effectif suffisant, échéances dépassées', async () => {
    const a = await arena();
    const [sam, tom] = [await newPlayer('sam'), await newPlayer('tom')];
    const nord = await newTeam('Nord', sam);
    await newTeam('Sud', tom);

    const first = await proposed(a.lea, a.rapides);
    clock = later(HOUR_MS);
    const declined = duelOf(await answer(a.max, first.id, false));
    expect(declined).toMatchObject({
      status: 'declined',
      pendingUntil: null,
      answeredAt: iso(HOUR_MS),
      finishedAt: iso(HOUR_MS),
      result: null,
    });
    expectReply(await answer(a.max, first.id, true), 409, DUEL_NOT_PROPOSED);
    expectReply(await cancel(a.max, first.id), 409, DUEL_NOT_CANCELLABLE);

    // Membres visibles du capitaine défié : un compte sanctionné ne compte pas.
    const second = await proposed(a.max, a.foulees, 3);
    players.setModerationStatus(a.ines.playerId, 'banned');
    expectReply(await answer(a.lea, second.id, true), 409, NOT_ENOUGH_MEMBERS);
    players.setModerationStatus(a.ines.playerId, 'active');
    clock = later(2 * HOUR_MS);
    const accepted = duelOf(await answer(a.lea, second.id, true));
    expect(accepted).toMatchObject({
      status: 'preparing',
      answeredAt: iso(2 * HOUR_MS),
      pendingUntil: iso(74 * HOUR_MS),
      finishedAt: null,
    });
    expect(accepted.myTeam).toMatchObject({ id: a.foulees, side: 'challenged' });

    // Préparation hors délai : présentée annulée à son échéance, sans action possible. Les
    // Foulées sont occupées par ce duel : Sud propose à Nord.
    const third = await proposed(tom, nord, 1);
    clock = later(74 * HOUR_MS);
    expectReply(await select(a.lea, second.id, [a.lea]), 409, DUEL_NOT_PREPARING);
    expectReply(await confirm(a.hugo, second.id), 409, DUEL_NOT_PREPARING);
    expect(await seen(a.hugo, second.id)).toMatchObject({
      status: 'cancelled',
      pendingUntil: null,
      finishedAt: iso(74 * HOUR_MS),
    });

    // Proposition hors délai (échue à +50 h) : la réponse est refusée, et une nouvelle
    // proposition l'annule d'abord.
    expect(third.pendingUntil).toBe(iso(50 * HOUR_MS));
    expectReply(await answer(sam, third.id, true), 409, DUEL_NOT_PROPOSED);
    const again = await proposed(tom, nord, 1);
    expect(again.id).not.toBe(third.id);
    expect(await seen(sam, third.id)).toMatchObject({
      status: 'cancelled',
      pendingUntil: null,
      finishedAt: third.pendingUntil,
    });
  });

  it('sélection et confirmations personnelles : le duel ne démarre qu’à effectifs confirmés égaux', async () => {
    const a = await arena();
    const outsider = await newPlayer('outsider');
    const duel = await proposed(a.lea, a.rapides);
    expect(duelOf(await answer(a.max, duel.id, true)).pendingUntil).toBe(iso(72 * HOUR_MS));

    expectReply(await select(a.lea, duel.id, [a.lea, a.hugo, a.ines]), 409, SELECTION_TOO_LARGE);
    expectReply(await select(a.lea, duel.id, [a.lea, a.zoe]), 404, PLAYER_NOT_FOUND);
    expectReply(await select(a.lea, duel.id, [outsider]), 404, PLAYER_NOT_FOUND);

    const selected = duelOf(await select(a.lea, duel.id, [a.lea, a.hugo]));
    expect(lineupOf(selected)).toEqual([
      ['hugo', false],
      ['lea', false],
    ]);
    expect(selected.myTeam).toMatchObject({ selectedCount: 2, confirmedCount: 0 });
    expect(selected.me).toEqual({ role: 'captain', selected: true, confirmed: false, contributionMeters: null });

    // Confirmation strictement personnelle, répétable, retirable.
    expectReply(await confirm(a.ines, duel.id), 409, NOT_SELECTED);
    const byHugo = await confirm(a.hugo, duel.id);
    expect(duelOf(byHugo).me.confirmed).toBe(true);
    expect(duelOf(byHugo).myTeam.confirmedCount).toBe(1);
    expect((await confirm(a.hugo, duel.id)).body).toBe(byHugo.body);
    const withdrawn = duelOf(await withdraw(a.hugo, duel.id));
    expect(withdrawn.me.confirmed).toBe(false);
    expect((await withdraw(a.hugo, duel.id)).body).toBe(JSON.stringify({ duel: withdrawn }));
    expect(duelOf(await confirm(a.lea, duel.id)).myTeam.confirmedCount).toBe(1);
    expect((await seen(a.hugo, duel.id)).me.confirmed).toBe(false);
    expect(duelOf(await confirm(a.hugo, duel.id)).myTeam.confirmedCount).toBe(2);

    // L'adversaire voit qui participe : un compte public par son profil, un compte privé sous un
    // alias propre au duel, sans identifiant ni distance.
    const hugoPrivate = await app.inject({
      method: 'PUT',
      url: '/api/players/me/visibility',
      headers: a.hugo.headers,
      payload: { accountVisibility: 'private' },
    });
    expect(hugoPrivate.statusCode, hugoPrivate.body).toBe(200);
    const fromMax = await read(a.max, duel.id);
    expect(duelOf(fromMax).opponent.confirmedCount).toBe(2);
    expect(duelOf(fromMax).lineup).toEqual([]);
    const opponents = duelOf(fromMax).opponentLineup ?? [];
    expect(opponents.map((entry) => [entry.player?.username ?? null, entry.confirmed])).toEqual([
      [null, true],
      ['lea', true],
    ]);
    expect(opponents[0]?.alias).toMatch(/^user-[0-9a-f]{10}$/);
    expect(opponents[1]?.alias).toBeNull();
    expect(fromMax.body).not.toContain(a.hugo.playerId);
    expect(fromMax.body).not.toContain('"hugo"');
    expect((await seen(a.max, duel.id)).opponentLineup?.[0]?.alias).toBe(opponents[0]?.alias);
    expect((await seen(a.lea, duel.id)).opponentLineup).toEqual([]);

    // Retiré : il perd sa confirmation ; gardé : il garde la sienne ; repris : il doit reconfirmer.
    expect(lineupOf(duelOf(await select(a.lea, duel.id, [a.lea, a.ines])))).toEqual([
      ['ines', false],
      ['lea', true],
    ]);
    const reselected = duelOf(await select(a.lea, duel.id, [a.lea, a.hugo]));
    expect(lineupOf(reselected)).toEqual([
      ['hugo', false],
      ['lea', true],
    ]);
    expect(reselected.status).toBe('preparing');

    expectReply(await select(a.max, duel.id, [a.max, a.zoe]), 200);
    expectReply(await confirm(a.max, duel.id), 200);
    const waiting = duelOf(await confirm(a.zoe, duel.id));
    expect(waiting.status).toBe('preparing');
    expect(waiting.myTeam.confirmedCount).toBe(2);
    expect(waiting.opponent.confirmedCount).toBe(1);

    clock = later(2 * HOUR_MS);
    const started = duelOf(await confirm(a.hugo, duel.id));
    expect(started).toMatchObject({
      status: 'active',
      pendingUntil: null,
      startsAt: iso(2 * HOUR_MS),
      competitionEndsAt: iso(2 * HOUR_MS + 7 * DAY_MS),
      syncEndsAt: iso(2 * HOUR_MS + 8 * DAY_MS),
      finishedAt: null,
    });
    expect(started.myTeam).toMatchObject({ selectedCount: 2, confirmedCount: 2, distanceMeters: 0 });
    expect(started.opponent).toMatchObject({ confirmedCount: 2, distanceMeters: 0 });
    expect(started.me).toEqual({ role: 'member', selected: true, confirmed: true, contributionMeters: 0 });

    // Après le départ, les listes sont figées.
    expectReply(await select(a.lea, duel.id, [a.lea, a.ines]), 409, DUEL_NOT_PREPARING);
    expectReply(await confirm(a.ines, duel.id), 409, DUEL_NOT_PREPARING);
    expectReply(await withdraw(a.hugo, duel.id), 409, DUEL_NOT_PREPARING);
    expectReply(await cancel(a.lea, duel.id), 409, DUEL_NOT_CANCELLABLE);

    // Une notification par joueur ajouté et par duel, jamais au capitaine qui sélectionne.
    const selectedFor = async (player: TestSession) => (await notificationsOf(player, 'duel_selected')).map((n) => n.data);
    expect(await selectedFor(a.hugo)).toEqual([{ duelId: duel.id, teamName: 'Club des Rapides' }]);
    expect(await selectedFor(a.ines)).toEqual([{ duelId: duel.id, teamName: 'Club des Rapides' }]);
    expect(await selectedFor(a.zoe)).toEqual([{ duelId: duel.id, teamName: 'Les Foulées' }]);
    expect(await selectedFor(a.lea)).toEqual([]);
    expect(await selectedFor(a.max)).toEqual([]);
  });

  it('la sélection affichée écarte les joueurs masqués, sans changer les effectifs', async () => {
    const a = await arena();
    const duel = await proposed(a.lea, a.rapides);
    expectReply(await answer(a.max, duel.id, true), 200);
    expectReply(await select(a.lea, duel.id, [a.lea, a.hugo]), 200);

    players.setModerationStatus(a.hugo.playerId, 'banned');
    const withoutBanned = await seen(a.lea, duel.id);
    expect(lineupOf(withoutBanned)).toEqual([['lea', false]]);
    expect(withoutBanned.myTeam.selectedCount).toBe(2);
    expectReply(await select(a.lea, duel.id, [a.lea, a.hugo]), 404, PLAYER_NOT_FOUND);
    players.setModerationStatus(a.hugo.playerId, 'active');

    // Un blocage entre coéquipiers masque l'un à l'autre, dans les deux sens.
    await moderation.block(a.lea.playerId, a.hugo.playerId);
    expect(lineupOf(await seen(a.lea, duel.id))).toEqual([['lea', false]]);
    expect(lineupOf(await seen(a.hugo, duel.id))).toEqual([['hugo', false]]);
    expect((await seen(a.hugo, duel.id)).myTeam.selectedCount).toBe(2);
    expectReply(await select(a.lea, duel.id, [a.lea, a.hugo]), 404, PLAYER_NOT_FOUND);
  });

  it('annulation par l’un ou l’autre capitaine avant le départ', async () => {
    const a = await arena();
    const first = await proposed(a.lea, a.rapides);
    clock = later(HOUR_MS);
    expectReply(await cancel(a.hugo, first.id), 403, NOT_CAPTAIN);
    expect(duelOf(await cancel(a.max, first.id))).toMatchObject({
      status: 'cancelled',
      pendingUntil: null,
      finishedAt: iso(HOUR_MS),
    });
    expectReply(await cancel(a.lea, first.id), 409, DUEL_NOT_CANCELLABLE);

    const second = await proposed(a.lea, a.rapides);
    expectReply(await answer(a.max, second.id, true), 200);
    expectReply(await select(a.lea, second.id, [a.lea]), 200);
    const cancelled = duelOf(await cancel(a.lea, second.id));
    expect(cancelled).toMatchObject({ status: 'cancelled', answeredAt: iso(HOUR_MS), finishedAt: iso(HOUR_MS) });
    expectReply(await confirm(a.lea, second.id), 409, DUEL_NOT_PREPARING);
  });

  it('départ, retrait ou fermeture d’équipe pendant la préparation ; liste figée après le départ', async () => {
    const a = await arena();
    const [sam, tom, eve] = [await newPlayer('sam'), await newPlayer('tom'), await newPlayer('eve')];
    await newTeam('Nord', sam);
    const sud = await newTeam('Sud', eve);

    const duel = await proposed(a.lea, a.rapides);
    expectReply(await answer(a.max, duel.id, true), 200);
    expectReply(await select(a.lea, duel.id, [a.lea, a.hugo]), 200);
    expectReply(await confirm(a.hugo, duel.id), 200);
    expectReply(await select(a.max, duel.id, [a.max, a.bob]), 200);

    // Départ et retrait : la sélection du joueur disparaît dans la même écriture.
    await leave(a.hugo);
    const afterLeave = await seen(a.lea, duel.id);
    expect(afterLeave.myTeam).toMatchObject({ selectedCount: 1, confirmedCount: 0 });
    expect(lineupOf(afterLeave)).toEqual([['lea', false]]);
    expectReply(await read(a.hugo, duel.id), 404, DUEL_NOT_FOUND);
    expectReply(await send(a.max, 'DELETE', `/api/teams/me/members/${a.bob.playerId}`), 204);
    expect((await seen(a.max, duel.id)).myTeam.selectedCount).toBe(1);
    expectReply(await read(a.bob, duel.id), 404, DUEL_NOT_FOUND);

    // Fermeture d'une équipe : ses duels qui n'ont pas démarré sont annulés.
    const closing = await proposed(sam, sud, 1);
    expectReply(await answer(eve, closing.id, true), 200);
    clock = later(HOUR_MS);
    await leave(sam);
    expect(await seen(eve, closing.id)).toMatchObject({ status: 'cancelled', finishedAt: iso(HOUR_MS) });
    expectReply(await read(sam, closing.id), 404, DUEL_NOT_FOUND);

    // Départ du duel, puis changements d'équipe : la liste ne bouge plus.
    expectReply(await select(a.lea, duel.id, [a.lea, a.ines]), 200);
    expectReply(await select(a.max, duel.id, [a.max, a.zoe]), 200);
    for (const player of [a.lea, a.ines, a.max]) expectReply(await confirm(player, duel.id), 200);
    const started = duelOf(await confirm(a.zoe, duel.id));
    expect(started.status).toBe('active');

    await leave(a.ines);
    await leave(a.zoe);
    await join(a.lea, a.zoe);
    await join(a.lea, tom);

    const day = later(DAY_MS, clock);
    await addActivity(a.lea, { startedAt: day, distanceMeters: 1_000 });
    await addActivity(a.ines, { startedAt: day, distanceMeters: 3_000 });
    await addActivity(a.zoe, { startedAt: day, distanceMeters: 2_000 });
    await addActivity(tom, { startedAt: day, distanceMeters: 9_000 });
    clock = later(2 * DAY_MS, clock);

    const fromLea = await seen(a.lea, duel.id);
    expect(fromLea.myTeam).toMatchObject({ selectedCount: 2, confirmedCount: 2, distanceMeters: 4_000 });
    expect(fromLea.opponent).toMatchObject({ confirmedCount: 2, distanceMeters: 2_000 });
    expect(lineupOf(fromLea)).toEqual([
      ['ines', true],
      ['lea', true],
    ]);

    // Participante partie : toujours de son côté, sans rôle ni sélection affichée.
    const fromInes = await seen(a.ines, duel.id);
    expect(fromInes.myTeam).toMatchObject({ id: a.foulees, side: 'challenger', distanceMeters: 4_000 });
    expect(fromInes.me).toEqual({ role: null, selected: true, confirmed: true, contributionMeters: 3_000 });
    expect(fromInes.lineup).toBeNull();

    // Passée dans l'équipe adverse : elle reste du côté de sa participation.
    const fromZoe = await seen(a.zoe, duel.id);
    expect(fromZoe.myTeam).toMatchObject({ id: a.rapides, side: 'challenged', distanceMeters: 2_000 });
    expect(fromZoe.opponent).toMatchObject({ id: a.foulees, distanceMeters: 4_000 });
    expect(fromZoe.me).toEqual({ role: null, selected: true, confirmed: true, contributionMeters: 2_000 });
    expect(fromZoe.lineup).toBeNull();

    // Arrivé après le départ : il voit le duel de son équipe, mais ne marque rien.
    const fromTom = await seen(tom, duel.id);
    expect(fromTom.me).toEqual({ role: 'member', selected: false, confirmed: false, contributionMeters: null });
    expect(lineupOf(fromTom)).toEqual([
      ['ines', true],
      ['lea', true],
    ]);
    expect((await seen(a.max, duel.id)).lineup?.map((entry) => entry.player.username)).toEqual(['max', 'zoe']);

    const listedForZoe = await send(a.zoe, 'GET', '/api/duels');
    expect(listedForZoe.json<{ duels: DuelBody[] }>().duels.map((listed) => listed.id)).toContain(duel.id);
  });

  it('score : sorties confirmées des participants, du sport du duel, réalisées pendant la compétition et reçues avant la fin de la synchronisation', async () => {
    const a = await arena();
    const duel = await startedDuel(a);
    const competitionEndsAt = later(7 * DAY_MS);
    const syncEndsAt = later(8 * DAY_MS);
    expect(duel.competitionEndsAt).toBe(competitionEndsAt.toISOString());

    await addActivity(a.lea, { startedAt: later(HOUR_MS), createdAt: later(2 * HOUR_MS), distanceMeters: 5_000 });
    // Arrondie par sortie, comme la colonne INTEGER de PostgreSQL : 1 001 + 1 001.
    await addActivity(a.lea, { startedAt: later(DAY_MS), distanceMeters: 1_000.5 });
    await addActivity(a.lea, { startedAt: later(2 * DAY_MS), distanceMeters: 1_000.5 });
    await addActivity(a.hugo, { startedAt: NOW, distanceMeters: 3_000 });
    await addActivity(a.hugo, { startedAt: later(-1), createdAt: later(HOUR_MS), distanceMeters: 9_000 });
    await addActivity(a.hugo, { startedAt: later(DAY_MS), distanceMeters: 20_000, sport: 'bike' });
    await addActivity(a.ines, { startedAt: later(DAY_MS), distanceMeters: 50_000 });
    await addActivity(a.max, { startedAt: later(3 * DAY_MS), distanceMeters: 4_000 });
    await addActivity(a.bob, { startedAt: later(3 * DAY_MS), distanceMeters: 50_000 });

    clock = later(4 * DAY_MS);
    const fromLea = await read(a.lea, duel.id);
    expect(duelOf(fromLea)).toMatchObject({
      status: 'active',
      myTeam: { distanceMeters: 10_002 },
      opponent: { distanceMeters: 4_000 },
      me: { contributionMeters: 7_002 },
      result: null,
    });
    // Participants adverses listés (#199), jamais leurs distances.
    const noDistances = (body: DuelBody) =>
      (body.opponentLineup ?? []).every((entry) => Object.keys(entry).sort().join() === 'alias,confirmed,player');
    expect(noDistances(duelOf(fromLea))).toBe(true);
    const fromMax = await read(a.max, duel.id);
    expect(duelOf(fromMax)).toMatchObject({
      myTeam: { distanceMeters: 4_000 },
      opponent: { distanceMeters: 10_002 },
      me: { contributionMeters: 4_000 },
    });
    expect(noDistances(duelOf(fromMax))).toBe(true);
    expect(fromMax.body).not.toContain('7002');
    expect((await seen(a.hugo, duel.id)).me.contributionMeters).toBe(3_000);
    expect((await seen(a.ines, duel.id)).me).toEqual({
      role: 'member',
      selected: false,
      confirmed: false,
      contributionMeters: null,
    });

    // Compétition finie : synchronisation en cours. Une sortie de la période reçue maintenant compte.
    clock = later(7 * DAY_MS + 12 * HOUR_MS);
    await addActivity(a.zoe, { startedAt: later(6 * DAY_MS), createdAt: clock, distanceMeters: 2_500 });
    await addActivity(a.zoe, { startedAt: competitionEndsAt, createdAt: clock, distanceMeters: 30_000 });
    expect(await seen(a.max, duel.id)).toMatchObject({ status: 'syncing', myTeam: { distanceMeters: 6_500 } });

    // Reçue à la limite exacte de la synchronisation : trop tard, même avant la clôture.
    clock = later(30 * 1000, syncEndsAt);
    await addActivity(a.zoe, { startedAt: later(6 * DAY_MS), createdAt: syncEndsAt, distanceMeters: 10_000 });
    expect(await seen(a.max, duel.id)).toMatchObject({ status: 'syncing', myTeam: { distanceMeters: 6_500 } });

    // Une minute après la synchronisation, la lecture clôt le duel : même résultat des deux côtés.
    clock = later(MINUTE_MS, syncEndsAt);
    const closedForLea = await seen(a.lea, duel.id);
    expect(closedForLea).toMatchObject({
      status: 'closed',
      finishedAt: clock.toISOString(),
      myTeam: { distanceMeters: 10_002 },
      opponent: { distanceMeters: 6_500 },
      me: { contributionMeters: 7_002 },
      // Points d'équipe (#199) : 100 + 2 pour le second participant ; l'effort du perdant,
      // 6 500 m sur 10 002 m, lui vaut 80 % × 102 × 0,65, arrondi à l'inférieur.
      result: { winnerTeamId: a.foulees, draw: false, points: { myTeam: 102, opponent: 53 } },
    });
    const closedForMax = await seen(a.max, duel.id);
    expect(closedForMax.result).toEqual({ winnerTeamId: a.foulees, draw: false, points: { myTeam: 53, opponent: 102 } });
    expect(closedForMax).toMatchObject({ myTeam: { distanceMeters: 6_500 }, opponent: { distanceMeters: 10_002 } });

    // Figé : une sortie ajoutée après la clôture, même datée dans les bornes, ne change plus rien.
    await addActivity(a.zoe, {
      startedAt: later(5 * DAY_MS),
      createdAt: later(7 * DAY_MS + HOUR_MS),
      distanceMeters: 99_000,
    });
    const frozen = await seen(a.zoe, duel.id);
    expect(frozen).toMatchObject({ myTeam: { distanceMeters: 6_500 }, me: { contributionMeters: 2_500 } });
    expect(frozen.result).toEqual(closedForMax.result);

    for (const participant of [a.lea, a.hugo, a.max, a.zoe]) {
      expect((await notificationsOf(participant, 'duel_closed')).map((n) => n.data)).toEqual([{ duelId: duel.id }]);
    }
    expect(await notificationsOf(a.ines, 'duel_closed')).toEqual([]);

    const listed = await send(a.lea, 'GET', '/api/duels');
    expect(listed.json<{ duels: DuelBody[] }>().duels.map((item) => [item.id, item.status])).toEqual([
      [duel.id, 'closed'],
    ]);
  });

  it('égalité explicite, 0 contre 0 compris, lue de la même façon par les deux équipes', async () => {
    const a = await arena();
    const first = await startedDuel(a, 1);
    await addActivity(a.lea, { startedAt: later(HOUR_MS), distanceMeters: 4_200.4 });
    await addActivity(a.max, { startedAt: later(2 * HOUR_MS), distanceMeters: 4_199.6 });

    clock = later(8 * DAY_MS + MINUTE_MS);
    // Égalité : chacun la moitié des 100 points de la victoire (#199).
    const draw = { winnerTeamId: null, draw: true, points: { myTeam: 50, opponent: 50 } };
    expect(await seen(a.lea, first.id)).toMatchObject({
      status: 'closed',
      myTeam: { distanceMeters: 4_200 },
      opponent: { distanceMeters: 4_200 },
      result: draw,
    });
    expect((await seen(a.max, first.id)).result).toEqual(draw);

    const second = await startedDuel(a, 1);
    clock = later(8 * DAY_MS + MINUTE_MS, clock);
    for (const player of [a.lea, a.max]) {
      expect(await seen(player, second.id)).toMatchObject({
        status: 'closed',
        myTeam: { distanceMeters: 0 },
        opponent: { distanceMeters: 0 },
        me: { contributionMeters: 0 },
        // 0 contre 0 : aucun effort, aucun point.
        result: { winnerTeamId: null, draw: true, points: { myTeam: 0, opponent: 0 } },
      });
    }
  });

  it('classement des équipes : points d’un duel clos, rang, duel en cours et blocages (#199)', async () => {
    interface RankingBody {
      teams: { rank: number; team: { id: string }; points: number; wins: number; draws: number; losses: number }[];
      me: { rank: number; points: number } | null;
    }
    const ranking = async (player: TestSession, query = '') => {
      const response = await send(player, 'GET', `/api/teams/leaderboard${query}`);
      expectReply(response, 200);
      return response.json<RankingBody>();
    };
    const standing = async (player: TestSession) => {
      const { team } = (await send(player, 'GET', '/api/teams/me')).json<{
        team: { points: number; rank: number | null; hasOpenDuel: boolean };
      }>();
      return { points: team.points, rank: team.rank, hasOpenDuel: team.hasOpenDuel };
    };
    const a = await arena();
    const [sam, solo] = [await newPlayer('sam'), await newPlayer('solo')];
    const nord = await newTeam('Nord', sam);

    expectReply(await send(null, 'GET', '/api/teams/leaderboard'), 401, UNAUTHENTICATED);
    for (const query of ['?limit=0', '?limit=51', '?limit=abc']) {
      expectReply(await send(a.lea, 'GET', `/api/teams/leaderboard${query}`), 400, { error: 'Limite invalide.' });
    }

    const duel = await startedDuel(a, 1);
    expect(await standing(a.lea)).toEqual({ points: 0, rank: 1, hasOpenDuel: true });
    await addActivity(a.lea, { startedAt: later(HOUR_MS), distanceMeters: 5_000 });
    await addActivity(a.max, { startedAt: later(2 * HOUR_MS), distanceMeters: 2_500 });
    clock = later(8 * DAY_MS + MINUTE_MS);
    expect((await seen(a.lea, duel.id)).result).toMatchObject({ points: { myTeam: 100, opponent: 40 } });

    // Le perdant marque selon son effort ; une équipe sans duel reste à 0, derrière.
    expect(await standing(a.lea)).toEqual({ points: 100, rank: 1, hasOpenDuel: false });
    expect(await standing(a.max)).toEqual({ points: 40, rank: 2, hasOpenDuel: false });
    expect(await ranking(solo)).toEqual({
      teams: [
        { rank: 1, team: expect.objectContaining({ id: a.foulees }), points: 100, wins: 1, draws: 0, losses: 0 },
        { rank: 2, team: expect.objectContaining({ id: a.rapides }), points: 40, wins: 0, draws: 0, losses: 1 },
        { rank: 3, team: expect.objectContaining({ id: nord }), points: 0, wins: 0, draws: 0, losses: 0 },
      ],
      me: null,
    });
    expect((await ranking(sam, '?limit=1')).teams.map((entry) => entry.rank)).toEqual([1]);
    expect((await ranking(sam, '?limit=1')).me).toEqual({ rank: 3, points: 0 });

    // Une équipe cachée par un blocage disparaît des lignes sans changer les rangs des autres.
    await moderation.block(sam.playerId, a.lea.playerId);
    expect((await ranking(sam)).teams.map((entry) => [entry.rank, entry.team.id])).toEqual([
      [2, a.rapides],
      [3, nord],
    ]);
  });

  it('une sortie envoyée deux fois par l’API pendant la synchronisation compte une seule fois', async () => {
    // `POST /api/activities` date la réception avec l'horloge réelle : le duel est démarré 7 jours
    // et demi plus tôt, pour que cet envoi tombe pendant sa synchronisation.
    const realNow = new Date();
    clock = later(-(7 * DAY_MS + 12 * HOUR_MS), realNow);
    const a = await arena();
    const duel = await startedDuel(a, 1);

    const outing = {
      clientActivityId: randomUUID(),
      activityType: 'run',
      startedAt: later(-DAY_MS, realNow).toISOString(),
      endedAt: later(-DAY_MS + 30 * MINUTE_MS, realNow).toISOString(),
      durationSeconds: 1800,
      distanceMeters: 5_000,
      coordinates: [],
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const sent = await app.inject({ method: 'POST', url: '/api/activities', headers: a.lea.headers, payload: outing });
      expect(sent.statusCode, sent.body).toBe(201);
      expect(sent.json<{ activityId: string }>().activityId).toBe(outing.clientActivityId);
    }
    // Hors sport, puis commencée après la fin de la compétition : sans effet.
    for (const ignored of [
      { ...outing, clientActivityId: randomUUID(), activityType: 'bike' },
      {
        ...outing,
        clientActivityId: randomUUID(),
        startedAt: later(-HOUR_MS, realNow).toISOString(),
        endedAt: later(-30 * MINUTE_MS, realNow).toISOString(),
      },
    ]) {
      const sent = await app.inject({ method: 'POST', url: '/api/activities', headers: a.lea.headers, payload: ignored });
      expect(sent.statusCode, sent.body).toBe(201);
    }

    clock = realNow;
    expect(await seen(a.lea, duel.id)).toMatchObject({
      status: 'syncing',
      myTeam: { distanceMeters: 5_000 },
      me: { contributionMeters: 5_000 },
    });
    expect((await seen(a.max, duel.id)).opponent.distanceMeters).toBe(5_000);
  });

  it('limite à 10 propositions par heure et par joueur, avec un 429 non mis en cache', async () => {
    const a = await arena();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expectReply(await propose(a.lea, 'pas-une-equipe'), 400, INVALID_PROPOSAL);
    }
    const limited = await propose(a.lea, a.rapides);
    expectReply(limited, 429);
    expect(limited.headers['retry-after']).toBeDefined();

    // Compteur propre à chaque joueur.
    expectReply(await propose(a.max, a.foulees), 201);
  });
});
