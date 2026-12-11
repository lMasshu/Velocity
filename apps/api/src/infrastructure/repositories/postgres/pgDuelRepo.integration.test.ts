import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ActivityType } from '../../../core/entities/activity.js';
import type { Player } from '../../../core/entities/player.js';
import { settleDueDuels } from '../../../core/services/duelService.js';
import { duelSchedule, preparationDeadline, proposalDeadline } from '../../../core/services/duelRules.js';
import { teamWeek } from '../../../core/services/teamWeek.js';
import { PgDuelRepository } from './pgDuelRepo.js';
import { PgModerationRepository } from './pgModerationRepo.js';
import { PgNotificationRepository } from './pgNotificationRepo.js';
import { PgPlayerRepository } from './pgPlayerRepo.js';
import { PgTeamRepository } from './pgTeamRepo.js';

/**
 * Duels sur une vraie base PostGIS (database/init.sql puis les migrations) : verrous des
 * écritures, départ unique, constante d'éligibilité partagée par la lecture et la clôture,
 * règlement concurrent et reprise après un arrêt brutal. Sans TEST_DATABASE_URL, la suite est
 * ignorée ; jamais une base partagée ou de production.
 */
const url = process.env.TEST_DATABASE_URL;

/**
 * Mercredi 4 mars 2020. `settle(at)` sans liste règle tous les duels échus de la base : des
 * dates de 2020 ne touchent jamais les duels des autres suites, datés de 2026.
 */
const T0 = new Date('2020-03-04T12:00:00.000Z');
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const later = (ms: number, from = T0) => new Date(from.getTime() + ms);

interface DuelRow {
  status: string;
  pending_until: Date;
  starts_at: Date | null;
  competition_ends_at: Date | null;
  sync_ends_at: Date | null;
  finished_at: Date | null;
  challenger_distance_meters: number | null;
  challenged_distance_meters: number | null;
  outcome: string | null;
}

describe.skipIf(!url)('duels en PostgreSQL', () => {
  let pool: pg.Pool;
  /** Seconde instance de l'API, avec ses propres connexions. */
  let otherPool: pg.Pool;
  let duels: PgDuelRepository;
  let otherDuels: PgDuelRepository;
  let teams: PgTeamRepository;
  let players: PgPlayerRepository;
  let moderation: PgModerationRepository;
  let notifications: PgNotificationRepository;
  const tag = randomUUID().slice(0, 8);
  const emails = `%.${tag}@duels.test`;
  let counter = 0;

  beforeAll(() => {
    pool = new pg.Pool({ connectionString: url, max: 8 });
    otherPool = new pg.Pool({ connectionString: url, max: 8 });
    duels = new PgDuelRepository(pool);
    otherDuels = new PgDuelRepository(otherPool);
    teams = new PgTeamRepository(pool);
    players = new PgPlayerRepository(pool);
    moderation = new PgModerationRepository(pool);
    notifications = new PgNotificationRepository(pool);
  });

  afterAll(async () => {
    // Équipes créées par les joueurs de ce lancement (ligne de sport de la création), duels d'abord
    // (ON DELETE RESTRICT), puis les joueurs : appartenances, sorties et notifications suivent.
    const ours = `SELECT DISTINCT s.team_id FROM team_weekly_sports s
                    JOIN players p ON p.id = s.chosen_by
                   WHERE p.email LIKE $1`;
    await pool.query(
      `DELETE FROM duels WHERE challenger_team_id IN (${ours}) OR challenged_team_id IN (${ours})`,
      [emails],
    );
    await pool.query(`DELETE FROM teams WHERE id IN (${ours})`, [emails]);
    await pool.query('DELETE FROM players WHERE email LIKE $1', [emails]);
    await pool.end();
    await otherPool.end();
  });

  /** Pseudo unique par lancement ; l'initiale garde l'ordre alphabétique des prénoms. */
  async function create(name: string): Promise<Player> {
    counter += 1;
    return players.create({
      email: `${name}.${counter}.${tag}@duels.test`,
      username: `${name}_${counter}_${tag}`,
      passwordHash: 'x',
      auth0Sub: null,
    });
  }

  /** Équipe du capitaine, membres compris (invitations acceptées). */
  async function newTeam(captain: Player, name: string, members: Player[] = []): Promise<string> {
    const created = await teams.create({ captainId: captain.id, name, sport: 'run', week: teamWeek(T0), at: T0 });
    if (created === 'already-in-team') throw new Error(`Équipe « ${name} » non créée`);
    for (const member of members) {
      const invited = await teams.invite({ captainId: captain.id, inviteeId: member.id, at: T0 });
      if (typeof invited === 'string') throw new Error(`Invitation refusée : ${invited}`);
      const joined = await teams.acceptInvitation({
        inviteeId: member.id,
        invitationId: invited.invitation.id,
        hiddenIds: [],
        at: T0,
      });
      if (typeof joined === 'string') throw new Error(`Acceptation refusée : ${joined}`);
    }
    return created.team.id;
  }

  const propose = (
    captain: Player,
    opponentTeamId: string,
    participantCount: number,
    options: { at?: Date; hiddenIds?: string[]; repo?: PgDuelRepository } = {},
  ) => {
    const at = options.at ?? T0;
    return (options.repo ?? duels).propose({
      captainId: captain.id,
      opponentTeamId,
      sport: 'run',
      participantCount,
      hiddenIds: options.hiddenIds ?? [],
      at,
      pendingUntil: proposalDeadline(at),
    });
  };

  /** Duel proposé puis accepté : en préparation. */
  async function preparingDuel(
    challenger: Player,
    challengedCaptain: Player,
    opponentTeamId: string,
    participantCount: number,
  ): Promise<string> {
    const proposed = await propose(challenger, opponentTeamId, participantCount);
    if (typeof proposed === 'string') throw new Error(`Proposition refusée : ${proposed}`);
    const answered = await duels.answer({
      captainId: challengedCaptain.id,
      duelId: proposed.duelId,
      accept: true,
      hiddenIds: [],
      at: T0,
      pendingUntil: preparationDeadline(T0),
    });
    if (answered !== 'accepted') throw new Error(`Réponse refusée : ${answered}`);
    return proposed.duelId;
  }

  async function selectPlayers(captain: Player, duelId: string, selected: Player[]): Promise<void> {
    const change = await duels.replaceSelection({
      captainId: captain.id,
      duelId,
      playerIds: selected.map((player) => player.id),
      hiddenIds: [],
      at: T0,
    });
    if (typeof change === 'string') throw new Error(`Sélection refusée : ${change}`);
  }

  const confirmAs = (repo: PgDuelRepository, player: Player, duelId: string, at = T0) =>
    repo.confirm({ playerId: player.id, duelId, at, schedule: duelSchedule(at) });

  /** Duel démarré à T0 ; le premier joueur de chaque liste est le capitaine de son équipe. */
  async function activeDuel(challengers: Player[], challenged: Player[], opponentTeamId: string): Promise<string> {
    const [challengerCaptain] = challengers;
    const [challengedCaptain] = challenged;
    if (!challengerCaptain || !challengedCaptain) throw new Error('Capitaine manquant');
    const duelId = await preparingDuel(challengerCaptain, challengedCaptain, opponentTeamId, challengers.length);
    await selectPlayers(challengerCaptain, duelId, challengers);
    await selectPlayers(challengedCaptain, duelId, challenged);
    const outcomes = [];
    for (const player of [...challengers, ...challenged]) outcomes.push(await confirmAs(duels, player, duelId));
    expect(outcomes.at(-1)).toBe('started');
    return duelId;
  }

  /** Sortie enregistrée telle quelle, avec son heure de réception (`created_at`). */
  async function addActivity(
    player: Player,
    activity: { startedAt: Date; distanceMeters: number; createdAt?: Date; sport?: ActivityType; simulated?: boolean },
  ): Promise<void> {
    await pool.query(
      `INSERT INTO activities (player_id, activity_type, started_at, ended_at, distance_meters, duration_seconds, created_at,
                               is_simulated)
       VALUES ($1, $2, $3, $3::timestamptz + interval '1 hour', $4, 3600, $5, $6)`,
      [
        player.id,
        activity.sport ?? 'run',
        activity.startedAt,
        activity.distanceMeters,
        activity.createdAt ?? activity.startedAt,
        activity.simulated ?? false,
      ],
    );
  }

  async function duelRow(duelId: string): Promise<DuelRow> {
    const { rows } = await pool.query<DuelRow>(
      `SELECT status, pending_until, starts_at, competition_ends_at, sync_ends_at, finished_at,
              challenger_distance_meters, challenged_distance_meters, outcome
         FROM duels WHERE id = $1`,
      [duelId],
    );
    const [row] = rows;
    if (!row) throw new Error('Duel introuvable');
    return row;
  }

  async function contributions(duelId: string): Promise<Record<string, number | null>> {
    const { rows } = await pool.query<{ player_id: string; distance_meters: number | null }>(
      'SELECT player_id, distance_meters FROM duel_participants WHERE duel_id = $1',
      [duelId],
    );
    return Object.fromEntries(rows.map((row) => [row.player_id, row.distance_meters]));
  }

  /** Points d'équipe inscrits au registre pour ce duel (#199), par côté. */
  async function ledger(duelId: string): Promise<Record<string, number>> {
    const { rows } = await pool.query<{ side: string; points: number }>(
      'SELECT side, points FROM team_duel_points WHERE duel_id = $1',
      [duelId],
    );
    return Object.fromEntries(rows.map((row) => [row.side, row.points]));
  }

  /** Notifications `duel_closed` du duel, par destinataire. */
  async function closedNotices(duelId: string): Promise<Record<string, unknown[]>> {
    const { rows } = await pool.query<{ player_id: string; payload: unknown }>(
      `SELECT player_id, payload FROM notifications WHERE type = 'duel_closed' AND dedupe_key = $1`,
      [duelId],
    );
    const byPlayer: Record<string, unknown[]> = {};
    for (const row of rows) (byPlayer[row.player_id] ??= []).push(row.payload);
    return byPlayer;
  }

  const read = (viewer: Player, duelId: string, hiddenIds: string[] = []) =>
    duels.findForViewer({ duelId, viewerId: viewer.id, hiddenIds });

  const lineupNames = (lineup: { player: { username: string } }[] | null | undefined) =>
    lineup?.map((entry) => entry.player.username.split('_')[0]);

  it('propose sous les verrous : refus dans l’ordre, blocage et un seul duel ouvert par paire', async () => {
    const [lea, hugo, max, zoe, outsider] = [
      await create('lea'),
      await create('hugo'),
      await create('max'),
      await create('zoe'),
      await create('outsider'),
    ];
    const foulees = await newTeam(lea, 'Les Foulées', [hugo]);
    const rapides = await newTeam(max, 'Club des Rapides', [zoe]);

    expect(await propose(outsider, rapides, 1)).toBe('no-team');
    expect(await propose(hugo, rapides, 1)).toBe('not-captain');
    expect(await propose(lea, randomUUID(), 1)).toBe('opponent-not-found');
    expect(await propose(lea, 'pas-une-equipe', 1)).toBe('opponent-not-found');
    expect(await propose(lea, foulees, 1)).toBe('opponent-not-found');

    // Membres visibles du capitaine, lui compris : ni joueur caché, ni compte sanctionné.
    expect(await propose(lea, rapides, 3)).toBe('not-enough-members');
    expect(await propose(lea, rapides, 2, { hiddenIds: [hugo.id] })).toBe('not-enough-members');
    await pool.query(`UPDATE players SET account_status = 'banned' WHERE id = $1`, [hugo.id]);
    expect(await propose(lea, rapides, 2)).toBe('not-enough-members');
    await pool.query(`UPDATE players SET account_status = 'active' WHERE id = $1`, [hugo.id]);

    // Blocage entre un membre de chaque équipe, dans un sens comme dans l'autre.
    await moderation.block(zoe.id, hugo.id);
    expect(await propose(lea, rapides, 2)).toBe('opponent-not-found');
    expect(await propose(max, foulees, 2)).toBe('opponent-not-found');
    await moderation.unblock(zoe.id, hugo.id);

    // Deux propositions simultanées de la paire, une dans chaque sens : un seul duel. L'autre
    // capitaine voit l'équipe adverse engagée par sa proposition ; la sienne, qui n'a fait que
    // la recevoir, ne l'est pas (#199).
    const raced = await Promise.all([
      propose(lea, rapides, 2),
      propose(max, foulees.toUpperCase(), 2, { repo: otherDuels }),
    ]);
    const created = raced.filter((outcome) => typeof outcome !== 'string');
    expect(raced.filter((outcome) => outcome === 'opponent-duel-open')).toHaveLength(1);
    expect(created).toHaveLength(1);
    const [first] = created;
    if (!first) throw new Error('Aucun duel créé');
    expect([max.id, lea.id]).toContain(first.challengedCaptainId);

    // L'index unique partiel reste le filet de sécurité, quel que soit le sens.
    await expect(
      pool.query(
        `INSERT INTO duels (challenger_team_id, challenged_team_id, sport, participant_count, pending_until)
         VALUES ($1, $2, 'run', 1, $3)`,
        [rapides, foulees, later(DAY_MS)],
      ),
    ).rejects.toMatchObject({ code: '23505', constraint: 'duels_open_pair_uniq' });

    // Échu, le duel est annulé à son échéance par la proposition suivante, qui crée le sien.
    const deadline = proposalDeadline(T0);
    const again = await propose(lea, rapides, 1, { at: deadline });
    if (typeof again === 'string') throw new Error(`Proposition refusée : ${again}`);
    expect(await duelRow(first.duelId)).toMatchObject({ status: 'cancelled', finished_at: deadline });
    expect(await duelRow(again.duelId)).toMatchObject({ status: 'proposed', pending_until: proposalDeadline(deadline) });

    // Un seul duel engagé par équipe (#199) : Les Foulées, qui ont proposé, ne peuvent ni
    // proposer ni être défiées ; une proposition reçue n'engage pas Rapides.
    const sam = await create('sam');
    const nord = await newTeam(sam, 'Nord');
    expect(await propose(sam, foulees, 1, { at: deadline })).toBe('opponent-duel-open');
    expect(await propose(lea, nord, 1, { at: deadline })).toBe('team-duel-open');
    const fromNord = await propose(sam, rapides, 1, { at: deadline });
    if (typeof fromNord === 'string') throw new Error(`Proposition refusée : ${fromNord}`);

    // Refus du capitaine défié seulement ; l'acceptation revérifie le blocage.
    const answer = (captain: Player, accept: boolean) =>
      duels.answer({
        captainId: captain.id,
        duelId: again.duelId,
        accept,
        hiddenIds: [],
        at: deadline,
        pendingUntil: preparationDeadline(deadline),
      });
    expect(await answer(outsider, true)).toBe('not-found');
    expect(await answer(lea, true)).toBe('not-captain');
    expect(await answer(zoe, true)).toBe('not-captain');
    await moderation.block(hugo.id, zoe.id);
    expect(await answer(max, true)).toBe('opponent-not-found');
    expect(await answer(max, false)).toBe('declined');
    expect(await duelRow(again.duelId)).toMatchObject({ status: 'declined', finished_at: deadline });
    expect(await answer(max, true)).toBe('not-proposed');

    // Une seule demande reçue acceptée à la fois : l'autre reste en attente, refusée à
    // l'acceptation tant que le premier duel est en préparation.
    const tom = await create('tom');
    await newTeam(tom, 'Sud');
    const fromSud = await propose(tom, rapides, 1, { at: deadline });
    if (typeof fromSud === 'string') throw new Error(`Proposition refusée : ${fromSud}`);
    const acceptedAt = new Date(deadline.getTime() + HOUR_MS);
    const accept = (duelId: string) =>
      duels.answer({
        captainId: max.id,
        duelId,
        accept: true,
        hiddenIds: [],
        at: acceptedAt,
        pendingUntil: preparationDeadline(acceptedAt),
      });
    expect(await accept(fromNord.duelId)).toBe('accepted');
    expect(await duelRow(fromSud.duelId)).toMatchObject({ status: 'proposed' });
    expect(await accept(fromSud.duelId)).toBe('team-duel-open');
  });

  it('deux dernières confirmations simultanées ne démarrent le duel qu’une fois', async () => {
    // Trois duels en parallèle, entre trois paires d'équipes : une équipe n'a qu'un duel
    // ouvert (#199). Chacun attend sa dernière confirmation des deux côtés.
    const pairs: { lea: Player; captain: Player; duelId: string }[] = [];
    for (const name of ['max', 'sam', 'tom']) {
      const lea = await create(`lea${name}`);
      await newTeam(lea, `Les Foulées de ${name}`);
      const captain = await create(name);
      const duelId = await preparingDuel(lea, captain, await newTeam(captain, `Club de ${name}`), 1);
      await selectPlayers(lea, duelId, [lea]);
      await selectPlayers(captain, duelId, [captain]);
      pairs.push({ lea, captain, duelId });
    }

    const at = later(HOUR_MS);
    const outcomes = await Promise.all(
      pairs.map(({ lea, captain, duelId }) =>
        Promise.all([confirmAs(duels, lea, duelId, at), confirmAs(otherDuels, captain, duelId, at)]),
      ),
    );
    const schedule = duelSchedule(at);
    for (const [index, { lea, captain, duelId }] of pairs.entries()) {
      expect([...(outcomes[index] ?? [])].sort()).toEqual(['confirmed', 'started']);
      expect(await duelRow(duelId)).toMatchObject({
        status: 'active',
        starts_at: schedule.startsAt,
        competition_ends_at: schedule.competitionEndsAt,
        sync_ends_at: schedule.syncEndsAt,
      });
      // Listes figées : plus de retrait ni de nouvelle sélection.
      expect(await duels.withdrawConfirmation({ playerId: captain.id, duelId, at })).toBe('not-preparing');
      expect(
        await duels.replaceSelection({ captainId: lea.id, duelId, playerIds: [lea.id], hiddenIds: [], at }),
      ).toBe('not-preparing');
    }
  });

  it('score : la même constante à la lecture et à la clôture ; deux règlements simultanés ne closent qu’une fois', async () => {
    const [lea, hugo, ines, max, zoe, bob] = [
      await create('lea'),
      await create('hugo'),
      await create('ines'),
      await create('max'),
      await create('zoe'),
      await create('bob'),
    ];
    await newTeam(lea, 'Les Foulées', [hugo, ines]);
    const rapides = await newTeam(max, 'Club des Rapides', [zoe, bob]);
    const duelId = await activeDuel([lea, hugo], [max, zoe], rapides);
    const { competitionEndsAt, syncEndsAt } = duelSchedule(T0);

    await addActivity(lea, { startedAt: later(HOUR_MS), createdAt: later(2 * HOUR_MS), distanceMeters: 5_000 });
    // Bornes : le départ est inclus, la fin de la compétition et celle de la synchronisation exclues.
    await addActivity(lea, { startedAt: T0, distanceMeters: 1_000 });
    await addActivity(hugo, { startedAt: later(-1), createdAt: later(HOUR_MS), distanceMeters: 9_000 });
    await addActivity(hugo, { startedAt: later(6 * DAY_MS), createdAt: later(7 * DAY_MS + 12 * HOUR_MS), distanceMeters: 3_000 });
    await addActivity(hugo, { startedAt: competitionEndsAt, createdAt: later(HOUR_MS, competitionEndsAt), distanceMeters: 30_000 });
    await addActivity(hugo, { startedAt: later(DAY_MS), distanceMeters: 20_000, sport: 'bike' });
    await addActivity(zoe, { startedAt: later(3 * DAY_MS), distanceMeters: 2_500 });
    await addActivity(zoe, { startedAt: later(6 * DAY_MS), createdAt: syncEndsAt, distanceMeters: 10_000 });
    await addActivity(max, { startedAt: later(2 * DAY_MS), distanceMeters: 4_000 });
    // Sortie simulée d'un participant (#199) : jamais comptée.
    await addActivity(lea, { startedAt: later(DAY_MS), distanceMeters: 40_000, simulated: true });
    // Membres non sélectionnés : leurs sorties ne comptent jamais.
    await addActivity(ines, { startedAt: later(DAY_MS), distanceMeters: 50_000 });
    await addActivity(bob, { startedAt: later(DAY_MS), distanceMeters: 50_000 });

    const expectScore = async () => {
      expect((await read(lea, duelId))?.distances).toEqual({ challenger: 9_000, challenged: 6_500, viewer: 6_000 });
      expect((await read(max, duelId))?.distances).toEqual({ challenger: 9_000, challenged: 6_500, viewer: 4_000 });
      expect((await read(ines, duelId))?.distances).toEqual({ challenger: 9_000, challenged: 6_500, viewer: null });
    };
    await expectScore();

    // Deux instances, chacune par le passage périodique et par la lecture du duel échu.
    const at = later(MINUTE_MS, syncEndsAt);
    const settlements = await Promise.all([
      duels.settle(at),
      otherDuels.settle(at),
      duels.settle(at, [duelId]),
      otherDuels.settle(at, [duelId]),
    ]);
    expect(settlements.flatMap((settled) => settled.closedIds).filter((id) => id === duelId)).toHaveLength(1);

    expect(await duelRow(duelId)).toMatchObject({
      status: 'closed',
      finished_at: at,
      challenger_distance_meters: 9_000,
      challenged_distance_meters: 6_500,
      outcome: 'challenger',
    });
    expect(await contributions(duelId)).toEqual({
      [lea.id]: 6_000,
      [hugo.id]: 3_000,
      [max.id]: 4_000,
      [zoe.id]: 2_500,
    });
    const payload = { duelId };
    expect(await closedNotices(duelId)).toEqual({
      [lea.id]: [payload],
      [hugo.id]: [payload],
      [max.id]: [payload],
      [zoe.id]: [payload],
    });

    // Figé : une sortie ajoutée après coup, même dans les bornes, ne change plus le score lu.
    await addActivity(zoe, { startedAt: later(5 * DAY_MS), createdAt: later(7 * DAY_MS), distanceMeters: 99_000 });
    await expectScore();
    // Points d'équipe (#199) : 102 pour deux participants, et 80 % × 102 × 6 500 / 9 000 au perdant.
    expect((await read(lea, duelId))?.duel.result).toEqual({
      challengerDistanceMeters: 9_000,
      challengedDistanceMeters: 6_500,
      outcome: 'challenger',
      points: { challenger: 102, challenged: 58 },
    });
    expect(await ledger(duelId)).toEqual({ challenger: 102, challenged: 58 });

    // Classement : les points du registre, un rang de compétition, et l'équipe cachée écartée.
    const foulees = (await teams.findMembership(lea.id))?.team.id;
    if (!foulees) throw new Error('Équipe introuvable');
    const own = await teams.standing(foulees, at);
    expect(own).toMatchObject({ points: 102, hasOpenDuel: false });
    expect(await teams.standing(rapides, at)).toMatchObject({ points: 58 });
    const ranked = await teams.rankTeams({ viewerId: zoe.id, hiddenIds: [], weekStart: teamWeek(at).start, limit: 50 });
    const entry = ranked.find((row) => row.team.id === foulees);
    expect(entry).toMatchObject({ rank: own.rank, points: 102, wins: 1, draws: 0, losses: 0 });
    for (const [index, row] of ranked.entries()) {
      const previous = ranked[index - 1];
      if (previous) expect(previous.points).toBeGreaterThanOrEqual(row.points);
    }
    // Un lecteur sans équipe ne voit pas l'équipe d'un joueur caché (même règle que la recherche ;
    // avec une équipe, ce sont les blocages de ses membres qui comptent).
    const loner = await create('eve');
    const hidden = await teams.rankTeams({
      viewerId: loner.id,
      hiddenIds: [lea.id],
      weekStart: teamWeek(at).start,
      limit: 50,
    });
    expect(hidden.some((row) => row.team.id === foulees)).toBe(false);

    // Idempotent : un passage suivant ne trouve plus rien à régler pour ce duel.
    const again = await duels.settle(later(DAY_MS, at), [duelId]);
    expect(again).toEqual({ cancelledIds: [], closedIds: [] });
  });

  it('égalité au mètre près, 0 contre 0 compris', async () => {
    const [amy, ben] = [await create('amy'), await create('ben')];
    await newTeam(amy, 'Égalité A');
    const teamB = await newTeam(ben, 'Égalité B');
    const duelId = await activeDuel([amy], [ben], teamB);
    const at = later(MINUTE_MS, duelSchedule(T0).syncEndsAt);
    await duels.settle(at, [duelId]);
    expect(await duelRow(duelId)).toMatchObject({
      status: 'closed',
      challenger_distance_meters: 0,
      challenged_distance_meters: 0,
      outcome: 'draw',
    });
    expect(await contributions(duelId)).toEqual({ [amy.id]: 0, [ben.id]: 0 });
    // 0 contre 0 : inscrit au registre, sans point (#199).
    expect(await ledger(duelId)).toEqual({ challenger: 0, challenged: 0 });
  });

  it('un duel démarré avant les points d’équipe se clôt sans en attribuer (#199)', async () => {
    const [eli, fay] = [await create('eli'), await create('fay')];
    await newTeam(eli, 'Ancien A');
    const teamFay = await newTeam(fay, 'Ancien B');
    const duelId = await activeDuel([eli], [fay], teamFay);
    expect(await read(fay, duelId)).toMatchObject({ duel: { awardsPoints: true } });
    await pool.query('UPDATE duels SET awards_points = FALSE WHERE id = $1', [duelId]);
    await addActivity(eli, { startedAt: later(HOUR_MS), distanceMeters: 3_000 });

    await duels.settle(later(MINUTE_MS, duelSchedule(T0).syncEndsAt), [duelId]);
    expect(await duelRow(duelId)).toMatchObject({ status: 'closed', outcome: 'challenger' });
    expect((await read(fay, duelId))?.duel.result?.points).toBeNull();
    expect(await ledger(duelId)).toEqual({});
  });

  it('une somme au-delà d’un entier est plafonnée, à la lecture comme à la clôture', async () => {
    const [ivy, jon] = [await create('ivy'), await create('jon')];
    await newTeam(ivy, 'Plafond A');
    const teamJon = await newTeam(jon, 'Plafond B');
    const duelId = await activeDuel([ivy], [jon], teamJon);
    // Deux sorties acceptées dont la somme dépasse 2 147 483 647 m.
    await addActivity(ivy, { startedAt: later(HOUR_MS), distanceMeters: 1_400_000_000 });
    await addActivity(ivy, { startedAt: later(2 * HOUR_MS), distanceMeters: 1_400_000_000 });

    const reading = await read(ivy, duelId);
    expect(reading).not.toBeNull();

    await duels.settle(later(MINUTE_MS, duelSchedule(T0).syncEndsAt), [duelId]);
    expect(await duelRow(duelId)).toMatchObject({
      status: 'closed',
      challenger_distance_meters: 2_147_483_647,
      challenged_distance_meters: 0,
      outcome: 'challenger',
    });
  });

  it('une clôture en échec n’annule ni les autres clôtures ni les annulations du lot', async () => {
    const [kim, lou, mia, ned, ola, pia] = [
      await create('kim'),
      await create('lou'),
      await create('mia'),
      await create('ned'),
      await create('ola'),
      await create('pia'),
    ];
    await newTeam(kim, 'Échec A');
    const failing = await activeDuel([kim], [lou], await newTeam(lou, 'Échec B'));
    await newTeam(mia, 'Échec C');
    const healthy = await activeDuel([mia], [ned], await newTeam(ned, 'Échec D'));
    await newTeam(ola, 'Échec E');
    const expired = await propose(ola, await newTeam(pia, 'Échec F'), 1);
    if (typeof expired === 'string') throw new Error(`Proposition refusée : ${expired}`);

    // Déclencheur de test limité à ce duel : sa clôture lève une erreur.
    const fn = `duel_close_failure_${tag.replace(/[^a-z0-9]/g, '')}`;
    await pool.query(
      `CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN RAISE EXCEPTION 'clôture refusée pour le test'; END $$`,
    );
    await pool.query(
      `CREATE TRIGGER ${fn} BEFORE UPDATE ON duels FOR EACH ROW
       WHEN (OLD.id = '${failing}' AND NEW.status = 'closed') EXECUTE FUNCTION ${fn}()`,
    );
    try {
      const settled = await settleDueDuels(duels, later(MINUTE_MS, duelSchedule(T0).syncEndsAt));
      expect(settled.closedIds).toContain(healthy);
      expect(settled.closedIds).not.toContain(failing);
      expect(settled.cancelledIds).toContain(expired.duelId);
    } finally {
      await pool.query(`DROP TRIGGER ${fn} ON duels`);
      await pool.query(`DROP FUNCTION ${fn}()`);
    }

    expect(await duelRow(failing)).toMatchObject({ status: 'active' });
    expect(await duelRow(healthy)).toMatchObject({ status: 'closed' });
    expect(await duelRow(expired.duelId)).toMatchObject({ status: 'cancelled' });
    expect(Object.keys(await closedNotices(failing))).toHaveLength(0);

    // Une fois la cause levée, le passage suivant clôt le duel resté actif.
    await duels.settle(later(MINUTE_MS, duelSchedule(T0).syncEndsAt), [failing]);
    expect(await duelRow(failing)).toMatchObject({ status: 'closed' });
  });

  it('reprise : un règlement interrompu avant le COMMIT est repris par une nouvelle instance', async () => {
    const [ana, bea, cid, dan] = [await create('ana'), await create('bea'), await create('cid'), await create('dan')];
    await newTeam(ana, 'Équipe Ana');
    const teamBea = await newTeam(bea, 'Équipe Bea');
    await newTeam(dan, 'Équipe Dan');
    const teamCid = await newTeam(cid, 'Équipe Cid');
    const activeId = await activeDuel([ana], [bea], teamBea);
    // Une autre paire d'équipes : une équipe n'a qu'un duel ouvert (#199).
    const proposed = await propose(dan, teamCid, 1);
    if (typeof proposed === 'string') throw new Error(`Proposition refusée : ${proposed}`);
    await addActivity(ana, { startedAt: later(DAY_MS), distanceMeters: 1_500 });
    const at = later(MINUTE_MS, duelSchedule(T0).syncEndsAt);

    // Première instance : elle verrouille son lot, commence la clôture, puis s'arrête net.
    // Une connexion dédiée évite que le pool relaie l'erreur si elle arrive pendant la fermeture.
    const crashed = new pg.Client({ connectionString: url });
    crashed.on('error', () => undefined); // la coupure de la connexion est attendue
    try {
      await crashed.connect();
      await crashed.query('BEGIN');
      const { rows: locked } = await crashed.query(
        'SELECT id FROM duels WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [[activeId, proposed.duelId]],
      );
      expect(locked).toHaveLength(2);
      await crashed.query('UPDATE duel_participants SET distance_meters = 999 WHERE duel_id = $1', [activeId]);
      const { rows: backend } = await crashed.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      const pid = backend[0]?.pid;
      if (pid === undefined) throw new Error('Connexion introuvable');

      // Une autre instance passe sans attendre et saute les duels verrouillés.
      const skipped = await otherDuels.settle(at);
      expect(skipped.closedIds).not.toContain(activeId);
      expect(skipped.cancelledIds).not.toContain(proposed.duelId);

      await pool.query('SELECT pg_terminate_backend($1)', [pid]);
      for (let attempt = 0; ; attempt += 1) {
        const { rowCount } = await pool.query('SELECT 1 FROM pg_stat_activity WHERE pid = $1', [pid]);
        if (rowCount === 0) break;
        if (attempt >= 100) throw new Error('Connexion toujours ouverte');
        await wait(50);
      }
    } finally {
      await crashed.end();
    }

    // Rien n'a été validé ; la nouvelle instance reprend tout au passage suivant.
    expect(await duelRow(activeId)).toMatchObject({ status: 'active', finished_at: null });
    const resumed = await settleDueDuels(otherDuels, at);
    expect(resumed.closedIds).toContain(activeId);
    expect(resumed.cancelledIds).toContain(proposed.duelId);
    expect(await duelRow(proposed.duelId)).toMatchObject({
      status: 'cancelled',
      finished_at: proposalDeadline(T0),
    });
    expect(await duelRow(activeId)).toMatchObject({
      status: 'closed',
      finished_at: at,
      challenger_distance_meters: 1_500,
      challenged_distance_meters: 0,
      outcome: 'challenger',
    });
    expect(await contributions(activeId)).toEqual({ [ana.id]: 1_500, [bea.id]: 0 });
    expect(Object.keys(await closedNotices(activeId)).sort()).toEqual([ana.id, bea.id].sort());
  });

  it('lecture : membres actuels et participants figés seulement, sélection de son côté sans comptes masqués', async () => {
    const [lea, hugo, ines, max, zoe, outsider] = [
      await create('lea'),
      await create('hugo'),
      await create('ines'),
      await create('max'),
      await create('zoe'),
      await create('outsider'),
    ];
    await newTeam(lea, 'Les Foulées', [hugo, ines]);
    const rapides = await newTeam(max, 'Club des Rapides', [zoe]);
    const duelId = await activeDuel([lea, hugo], [max, zoe], rapides);

    expect(await read(outsider, duelId)).toBeNull();
    expect(await read(lea, randomUUID())).toBeNull();
    expect(await read(lea, 'pas-un-duel')).toBeNull();
    expect(await duels.listForViewer({ viewerId: outsider.id, openLimit: 50, finishedLimit: 20 })).toEqual([]);

    const fromLea = await read(lea, duelId);
    expect(fromLea).toMatchObject({ viewerSide: 'challenger', viewerRole: 'captain' });
    expect(fromLea?.counts).toEqual({
      challenger: { selected: 2, confirmed: 2 },
      challenged: { selected: 2, confirmed: 2 },
    });
    expect(lineupNames(fromLea?.lineup)).toEqual(['hugo', 'lea']);
    expect(lineupNames((await read(max, duelId))?.lineup)).toEqual(['max', 'zoe']);
    expect(lineupNames((await read(ines, duelId))?.lineup)).toEqual(['hugo', 'lea']);
    expect(await read(ines, duelId)).toMatchObject({ viewerRole: 'member', viewerParticipant: null });

    // Comptes masqués : écartés de la sélection affichée, toujours comptés.
    expect(lineupNames((await read(lea, duelId, [hugo.id]))?.lineup)).toEqual(['lea']);
    await pool.query(`UPDATE players SET account_status = 'suspended', suspended_until = NULL WHERE id = $1`, [hugo.id]);
    const withoutHugo = await read(lea, duelId);
    expect(lineupNames(withoutHugo?.lineup)).toEqual(['lea']);
    expect(withoutHugo?.counts.challenger.selected).toBe(2);
    expect(lineupNames((await read(hugo, duelId))?.lineup)).toEqual(['hugo', 'lea']);
    await pool.query(`UPDATE players SET account_status = 'active' WHERE id = $1`, [hugo.id]);

    // Parti pendant le duel : la liste ne change pas, il garde l'accès sans rôle ni sélection.
    expect(await teams.leave({ playerId: hugo.id, at: later(HOUR_MS) })).toBe('left');
    const fromHugo = await read(hugo, duelId);
    expect(fromHugo).toMatchObject({ viewerSide: 'challenger', viewerRole: null, lineup: null });
    expect(fromHugo?.viewerParticipant?.playerId).toBe(hugo.id);
    expect((await read(lea, duelId))?.counts.challenger).toEqual({ selected: 2, confirmed: 2 });
    const listed = await duels.listForViewer({ viewerId: hugo.id, openLimit: 50, finishedLimit: 20 });
    expect(listed.map((reading) => reading.duel.id)).toEqual([duelId]);
  });

  it('accepte les notifications d’équipe et de duel, sans auteur, une fois par événement', async () => {
    const [lea, max] = [await create('lea'), await create('max')];
    const duelId = randomUUID();
    await notifications.addGameEvent(lea.id, { type: 'team_invitation', data: { invitationId: duelId, teamName: 'Les Foulées' } }, duelId);
    await notifications.addGameEvent(lea.id, { type: 'duel_received', data: { duelId, teamName: 'Club des Rapides' } }, duelId);
    await notifications.addGameEvent(lea.id, { type: 'duel_selected', data: { duelId, teamName: 'Club des Rapides' } }, duelId);
    await notifications.addGameEvent(lea.id, { type: 'duel_closed', data: { duelId } }, duelId);
    // Rejouée, une notification n'est pas dupliquée.
    await notifications.addGameEvent(lea.id, { type: 'duel_closed', data: { duelId } }, duelId);

    const inbox = await notifications.list(lea.id, 10);
    expect(inbox.map((notification) => notification.type).sort()).toEqual([
      'duel_closed',
      'duel_received',
      'duel_selected',
      'team_invitation',
    ]);
    expect(inbox.find((notification) => notification.type === 'duel_closed')).toMatchObject({ data: { duelId } });

    await expect(
      pool.query(`INSERT INTO notifications (player_id, type, dedupe_key) VALUES ($1, 'duel_unknown', $2)`, [
        lea.id,
        randomUUID(),
      ]),
    ).rejects.toMatchObject({ code: '23514', constraint: 'notifications_type_check' });
    await expect(
      pool.query(
        `INSERT INTO notifications (player_id, type, actor_id, dedupe_key) VALUES ($1, 'duel_received', $2, $3)`,
        [lea.id, max.id, randomUUID()],
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'notifications_actor_check' });
    await expect(
      pool.query(`INSERT INTO notifications (player_id, type) VALUES ($1, 'duel_selected')`, [lea.id]),
    ).rejects.toMatchObject({ code: '23514', constraint: 'notifications_actor_check' });
  });
});
