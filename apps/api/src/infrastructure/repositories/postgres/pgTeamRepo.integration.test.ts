import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ActivityType } from '../../../core/entities/activity.js';
import type { Player } from '../../../core/entities/player.js';
import type { TeamMembership } from '../../../core/ports/teamRepository.js';
import { TeamService } from '../../../core/services/teamService.js';
import { teamWeek } from '../../../core/services/teamWeek.js';
import { PgModerationRepository } from './pgModerationRepo.js';
import { PgNotificationRepository } from './pgNotificationRepo.js';
import { PgPlayerRepository } from './pgPlayerRepo.js';
import { PgSocialRepository } from './pgSocialRepo.js';
import { PgTeamRepository } from './pgTeamRepo.js';

/**
 * Équipes sur une vraie base PostGIS (database/init.sql puis les migrations) : verrous,
 * appartenance unique, fermeture, filtres SQL avant les limites et classement hebdomadaire.
 * Sans TEST_DATABASE_URL, la suite est ignorée ; jamais une base partagée ou de production.
 */
const url = process.env.TEST_DATABASE_URL;

/** Un mercredi : semaine d'équipe du lundi 30 novembre au lundi 7 décembre 2026 (UTC). */
const NOW = new Date('2026-12-02T12:00:00.000Z');
const WEEK = teamWeek(NOW);
const HOUR_MS = 60 * 60 * 1000;

describe.skipIf(!url)('équipes en PostgreSQL', () => {
  let pool: pg.Pool;
  /** Session dans un fuseau très éloigné d'UTC : les semaines ne doivent pas en dépendre. */
  let farPool: pg.Pool;
  let teams: PgTeamRepository;
  let players: PgPlayerRepository;
  let social: PgSocialRepository;
  let moderation: PgModerationRepository;
  let notifications: PgNotificationRepository;
  let service: TeamService;
  const tag = randomUUID().slice(0, 8);
  const emails = `%.${tag}@equipes.test`;

  beforeAll(() => {
    pool = new pg.Pool({ connectionString: url, max: 8 });
    farPool = new pg.Pool({ connectionString: url, max: 2, options: '-c TimeZone=Pacific/Kiritimati' });
    teams = new PgTeamRepository(pool);
    players = new PgPlayerRepository(pool);
    social = new PgSocialRepository(pool);
    moderation = new PgModerationRepository(pool);
    notifications = new PgNotificationRepository(pool);
    service = new TeamService(teams, players, social, moderation, notifications, { now: () => NOW });
  });

  afterAll(async () => {
    // Équipes créées par les joueurs de ce lancement (ligne de sport de la création), duels d'abord
    // (ON DELETE RESTRICT), puis les joueurs : appartenances, invitations et sorties suivent.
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
    await farPool.end();
  });

  const create = (name: string): Promise<Player> =>
    players.create({
      email: `${name}.${tag}@equipes.test`,
      username: `${name}_${tag}`,
      passwordHash: 'x',
      auth0Sub: null,
    });

  async function newTeam(captainId: string, name: string, sport: ActivityType = 'run', repo = teams): Promise<string> {
    const created = await repo.create({ captainId, name, sport, week: WEEK, at: NOW });
    if (created === 'already-in-team') throw new Error(`Équipe « ${name} » non créée`);
    return created.team.id;
  }

  async function inviteTo(captainId: string, inviteeId: string, at = NOW): Promise<string> {
    const created = await teams.invite({ captainId, inviteeId, at });
    if (typeof created === 'string') throw new Error(`Invitation refusée : ${created}`);
    return created.invitation.id;
  }

  const accept = (inviteeId: string, invitationId: string) =>
    teams.acceptInvitation({ inviteeId, invitationId, hiddenIds: [], at: NOW });

  async function join(captainId: string, playerId: string): Promise<void> {
    const membership = await accept(playerId, await inviteTo(captainId, playerId));
    if (typeof membership === 'string') throw new Error(`Acceptation refusée : ${membership}`);
  }

  async function sanction(playerId: string): Promise<void> {
    await pool.query(`UPDATE players SET account_status = 'banned' WHERE id = $1`, [playerId]);
  }

  async function addActivity(
    playerId: string,
    activityType: ActivityType,
    startedAt: Date,
    distanceMeters: number,
  ): Promise<void> {
    await pool.query(
      `INSERT INTO activities (player_id, activity_type, started_at, ended_at, distance_meters, duration_seconds)
       VALUES ($1, $2, $3, $3::timestamptz + interval '1 hour', $4, 3600)`,
      [playerId, activityType, startedAt, distanceMeters],
    );
  }

  async function insertDuel(duel: {
    challenger: string;
    challenged: string;
    status: 'proposed' | 'preparing' | 'active';
    pendingUntil: Date;
  }): Promise<string> {
    const answeredAt = duel.status === 'proposed' ? null : new Date(NOW.getTime() - HOUR_MS);
    const startsAt = duel.status === 'active' ? new Date(NOW.getTime() - HOUR_MS) : null;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO duels (challenger_team_id, challenged_team_id, sport, participant_count, status,
                          pending_until, answered_at, starts_at, competition_ends_at, sync_ends_at)
       VALUES ($1, $2, 'run', 2, $3, $4, $5, $6,
               $6::timestamptz + interval '7 days', $6::timestamptz + interval '8 days')
       RETURNING id`,
      [duel.challenger, duel.challenged, duel.status, duel.pendingUntil, answeredAt, startsAt],
    );
    const [row] = rows;
    if (!row) throw new Error('Duel non créé');
    return row.id;
  }

  async function select(duelId: string, playerId: string, side: 'challenger' | 'challenged'): Promise<void> {
    await pool.query(
      `INSERT INTO duel_participants (duel_id, player_id, side, confirmed_at) VALUES ($1, $2, $3, $4)`,
      [duelId, playerId, side, NOW],
    );
  }

  it('deux acceptations simultanées du même joueur ne créent qu’une appartenance', async () => {
    for (let round = 0; round < 5; round += 1) {
      const [first, second, invitee] = [
        await create(`capa${round}`),
        await create(`capb${round}`),
        await create(`invite${round}`),
      ];
      await newTeam(first.id, `Première ${round}`);
      await newTeam(second.id, `Seconde ${round}`);
      const invitations = [await inviteTo(first.id, invitee.id), await inviteTo(second.id, invitee.id)];

      const results = await Promise.all(invitations.map((id) => accept(invitee.id, id)));
      const joined = results.filter((result): result is TeamMembership => typeof result !== 'string');
      expect(joined).toHaveLength(1);
      // Le perdant apprend qu'il a déjà une équipe, même si la gagnante a annulé son invitation
      // avant qu'il la relise : appartenance et invitation sont lues dans le même instantané.
      const lostIndex = results.findIndex((result) => typeof result === 'string');
      expect(results[lostIndex]).toBe('already-in-team');

      // Rejouée après coup, l'invitation annulée répond toujours de même, et son refus `not-found`.
      const lost = invitations[lostIndex];
      expect(await accept(invitee.id, lost)).toBe('already-in-team');
      expect(await teams.declineInvitation({ inviteeId: invitee.id, invitationId: lost, hiddenIds: [], at: NOW })).toBe(
        'not-found',
      );

      const { rows: memberships } = await pool.query('SELECT team_id FROM team_members WHERE player_id = $1', [
        invitee.id,
      ]);
      expect(memberships).toEqual([{ team_id: joined[0].team.id }]);
      const { rows: statuses } = await pool.query<{ status: string }>(
        'SELECT status FROM team_invitations WHERE invitee_id = $1 ORDER BY status',
        [invitee.id],
      );
      expect(statuses.map(({ status }) => status)).toEqual(['accepted', 'cancelled']);
    }
  });

  it('deux acceptations pour la dernière place : une seule entre, l’autre trouve l’équipe complète', async () => {
    const captain = await create('complet');
    const teamId = await newTeam(captain.id, 'Presque complète');
    const { rows: fillers } = await pool.query<{ id: string }>(
      `INSERT INTO players (username, email, password_hash)
       SELECT 'rempli' || g || '_' || $1, 'rempli' || g || '.' || $1 || '@equipes.test', 'x'
         FROM generate_series(1, 18) AS g
       RETURNING id`,
      [tag],
    );
    await pool.query(
      `INSERT INTO team_members (player_id, team_id, role, joined_at)
       SELECT unnest($1::uuid[]), $2, 'member', $3`,
      [fillers.map(({ id }) => id), teamId, NOW],
    );
    const [late, later] = [await create('dernier'), await create('dernieraussi')];
    const invitations = [await inviteTo(captain.id, late.id), await inviteTo(captain.id, later.id)];

    const results = await Promise.all([accept(late.id, invitations[0]), accept(later.id, invitations[1])]);
    expect(results.filter((result) => result === 'team-full')).toHaveLength(1);
    expect(results.filter((result) => typeof result !== 'string')).toHaveLength(1);
    const { rows } = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM team_members WHERE team_id = $1',
      [teamId],
    );
    expect(rows[0]?.count).toBe(20);
  });

  it('deux derniers départs simultanés ne ferment l’équipe qu’une fois, invitations et duels compris', async () => {
    const [lea, hugo, max, rival, swimmer, climber] = [
      await create('lea'),
      await create('hugo'),
      await create('max'),
      await create('rival'),
      await create('nageur'),
      await create('grimpeur'),
    ];
    const teamId = await newTeam(lea.id, 'Les Foulées');
    await join(lea.id, hugo.id);
    const pending = await inviteTo(lea.id, max.id);
    const rivals = await newTeam(rival.id, 'Club des Rapides');
    const swimmers = await newTeam(swimmer.id, 'Les Nageurs');
    const climbers = await newTeam(climber.id, 'Les Grimpeurs');

    // Proposition déjà hors délai, préparation avec la sélection de l'équipe, duel en cours.
    const expiredAt = new Date(NOW.getTime() - HOUR_MS);
    const proposed = await insertDuel({ challenger: teamId, challenged: rivals, status: 'proposed', pendingUntil: expiredAt });
    const preparing = await insertDuel({
      challenger: swimmers,
      challenged: teamId,
      status: 'preparing',
      pendingUntil: new Date(NOW.getTime() + 72 * HOUR_MS),
    });
    await select(preparing, swimmer.id, 'challenger');
    await select(preparing, lea.id, 'challenged');
    await select(preparing, hugo.id, 'challenged');
    const active = await insertDuel({
      challenger: teamId,
      challenged: climbers,
      status: 'active',
      pendingUntil: new Date(NOW.getTime() - 2 * HOUR_MS),
    });
    await select(active, hugo.id, 'challenger');

    const leftAt = new Date(NOW.getTime() + 60_000);
    const results = await Promise.all([
      teams.leave({ playerId: lea.id, at: leftAt }),
      teams.leave({ playerId: hugo.id, at: leftAt }),
    ]);
    expect([...results].sort()).toEqual(['closed', 'left']);

    const { rows: closed } = await pool.query<{ closed_at: Date }>('SELECT closed_at FROM teams WHERE id = $1', [teamId]);
    expect(closed[0]?.closed_at).toEqual(leftAt);
    const { rows: members } = await pool.query('SELECT 1 FROM team_members WHERE team_id = $1', [teamId]);
    expect(members).toEqual([]);
    const { rows: invitations } = await pool.query<{ status: string; responded_at: Date }>(
      'SELECT status, responded_at FROM team_invitations WHERE id = $1',
      [pending],
    );
    expect(invitations).toEqual([{ status: 'cancelled', responded_at: leftAt }]);

    const { rows: duels } = await pool.query<{ id: string; status: string; finished_at: Date | null }>(
      'SELECT id, status, finished_at FROM duels WHERE id = ANY($1::uuid[])',
      [[proposed, preparing, active]],
    );
    const byId = new Map(duels.map((duel) => [duel.id, duel]));
    // Hors délai, le duel était déjà présenté annulé à son échéance : elle reste son heure de fin.
    expect(byId.get(proposed)).toMatchObject({ status: 'cancelled', finished_at: expiredAt });
    expect(byId.get(preparing)).toMatchObject({ status: 'cancelled', finished_at: leftAt });
    expect(byId.get(active)).toMatchObject({ status: 'active', finished_at: null });

    const { rows: participants } = await pool.query<{ duel_id: string; player_id: string }>(
      'SELECT duel_id, player_id FROM duel_participants WHERE duel_id = ANY($1::uuid[]) ORDER BY duel_id, player_id',
      [[preparing, active]],
    );
    expect(participants).toEqual(
      [
        { duel_id: preparing, player_id: swimmer.id },
        { duel_id: active, player_id: hugo.id },
      ].sort((a, b) => (a.duel_id < b.duel_id ? -1 : a.duel_id > b.duel_id ? 1 : 0)),
    );

    expect(await teams.findMembership(lea.id)).toBeNull();
    expect(await teams.leave({ playerId: hugo.id, at: leftAt })).toBe('no-team');
    expect(await teams.listReceivedInvitations(max.id, [], WEEK.start, 50)).toEqual([]);
  });

  it('transmet le rôle, retire un membre et fait succéder le plus ancien membre visible', async () => {
    const [lea, hugo, ines, zoe] = [
      await create('capitaine'),
      await create('ancien'),
      await create('suivante'),
      await create('retiree'),
    ];
    const joinedAt = (playerId: string, hours: number) =>
      pool.query('UPDATE team_members SET joined_at = $2 WHERE player_id = $1', [
        playerId,
        new Date(NOW.getTime() + hours * HOUR_MS),
      ]);
    const teamId = await newTeam(lea.id, 'Relais');
    await join(lea.id, hugo.id);
    await joinedAt(hugo.id, 1);
    await join(lea.id, ines.id);
    await joinedAt(ines.id, 2);
    await join(lea.id, zoe.id);

    expect(await teams.removeMember({ captainId: hugo.id, memberId: zoe.id, at: NOW })).toBe('not-captain');
    expect(await teams.removeMember({ captainId: lea.id, memberId: randomUUID(), at: NOW })).toBe('not-member');
    expect(await teams.removeMember({ captainId: lea.id, memberId: zoe.id, at: NOW })).toBe('removed');
    expect(await teams.findMembership(zoe.id)).toBeNull();

    await sanction(ines.id);
    expect(await teams.transferCaptaincy({ captainId: lea.id, newCaptainId: ines.id, at: NOW })).toBe('not-member');
    await pool.query(`UPDATE players SET account_status = 'active' WHERE id = $1`, [ines.id]);
    expect(await teams.transferCaptaincy({ captainId: lea.id, newCaptainId: ines.id, at: NOW })).toBe('transferred');
    const { rows: captains } = await pool.query<{ player_id: string }>(
      `SELECT player_id FROM team_members WHERE team_id = $1 AND role = 'captain'`,
      [teamId],
    );
    expect(captains).toEqual([{ player_id: ines.id }]);

    // Ines part : Lea, la plus ancienne, est sanctionnée ; Hugo prend le rôle.
    await sanction(lea.id);
    expect(await teams.leave({ playerId: ines.id, at: NOW })).toBe('left');
    expect((await teams.findMembership(hugo.id))?.role).toBe('captain');
    expect((await teams.findMembership(lea.id))?.role).toBe('member');
  });

  it('classe la semaine sans compte sanctionné, joueur bloqué ni distance privée, sur le seul sport de la semaine', async () => {
    const [lea, hugo, zoe, bob, eve] = [
      await create('classee'),
      await create('coureur'),
      await create('privee'),
      await create('bloqueur'),
      await create('bannie'),
    ];
    await service.create(lea.id, 'Les Classés', 'run');
    for (const member of [hugo, zoe, bob, eve]) {
      const invitation = await service.invite(lea.id, member.id);
      await service.acceptInvitation(member.id, invitation.id);
    }
    await players.updateAccountVisibility(zoe.id, 'private');
    await social.follow(lea.id, zoe.id);
    await social.follow(zoe.id, lea.id);
    await moderation.block(bob.id, hugo.id);
    await sanction(eve.id);

    await addActivity(lea.id, 'run', WEEK.start, 5_000);
    await addActivity(lea.id, 'run', new Date('2026-11-30T18:00:00.000Z'), 7_000);
    await addActivity(hugo.id, 'run', new Date('2026-12-01T07:00:00.000Z'), 12_000);
    await addActivity(hugo.id, 'bike', new Date('2026-12-01T08:00:00.000Z'), 30_000);
    await addActivity(hugo.id, 'run', new Date(WEEK.start.getTime() - 1), 50_000);
    await addActivity(hugo.id, 'run', WEEK.end, 50_000);
    await addActivity(zoe.id, 'run', new Date('2026-12-01T19:00:00.000Z'), 20_000);
    await addActivity(bob.id, 'run', new Date('2026-12-01T20:00:00.000Z'), 1_000);
    await addActivity(eve.id, 'run', new Date('2026-12-01T21:00:00.000Z'), 100_000);

    const seenByHugo = await service.leaderboard(hugo.id);
    expect(seenByHugo.week).toEqual(WEEK);
    expect(seenByHugo.sport).toBe('run');
    const rows = seenByHugo.entries.map(({ rank, player, distanceMeters, activityCount }) => [
      rank,
      player.id,
      distanceMeters,
      activityCount,
    ]);
    expect(rows).toEqual([
      [1, lea.id, 12_000, 2],
      [1, hugo.id, 12_000, 1],
    ]);
    expect(seenByHugo.unranked.map(({ player }) => player.id)).toEqual([zoe.id]);

    const seenByLea = await service.leaderboard(lea.id);
    expect(seenByLea.entries.map(({ rank, player, distanceMeters }) => [rank, player.id, distanceMeters])).toEqual([
      [1, zoe.id, 20_000],
      [2, lea.id, 12_000],
      [2, hugo.id, 12_000],
      [4, bob.id, 1_000],
    ]);
    expect(seenByLea.unranked).toEqual([]);

    // Membres vus par Hugo : capitaine en tête, sans Bob (blocage) ni Eve (sanction).
    const team = await service.myTeam(hugo.id);
    expect(team?.members.map(({ player }) => player.id)).toEqual([lea.id, hugo.id, zoe.id]);

    // La notification d'invitation passe la contrainte des types de notification.
    const inbox = await notifications.list(hugo.id, 10);
    expect(inbox).toEqual([
      expect.objectContaining({
        type: 'team_invitation',
        data: expect.objectContaining({ teamName: 'Les Classés' }),
      }),
    ]);
  });

  it('persiste l’identité, conserve les délais indépendants et sérialise les renommages', async () => {
    const captain = await create('profil');
    const teamId = await newTeam(captain.id, 'Équipe initiale');
    const initial = await teams.findMembership(captain.id);
    expect(initial?.team).toMatchObject({
      nameChangedAt: null,
      avatarChangedAt: null,
      avatarUpdatedAt: null,
    });

    const image = {
      bytes: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
        'base64',
      ),
      mime: 'image/png' as const,
    };
    const withPhoto = await teams.saveTeamAvatar({ captainId: captain.id, image, at: NOW });
    expect(withPhoto).toMatchObject({ avatarChangedAt: NOW, avatarUpdatedAt: NOW });

    const renamedAt = new Date('2026-12-02T12:00:00.001Z');
    const renamed = await teams.renameTeam({ captainId: captain.id, name: 'Équipe active', at: renamedAt });
    expect(renamed).toMatchObject({ id: teamId, name: 'Équipe active', nameChangedAt: renamedAt });

    const profile = await teams.findPublicProfile(teamId, captain.id, [], WEEK.start);
    expect(profile).toMatchObject({
      id: teamId,
      name: 'Équipe active',
      avatarUrl: `/api/teams/${teamId}/avatar?v=${NOW.getTime()}`,
      memberCount: 1,
      sport: 'run',
    });
    expect(await teams.findPublicAvatar(teamId, captain.id, [])).toMatchObject({
      bytes: image.bytes,
      mime: 'image/png',
      updatedAt: NOW,
    });

    const avatarAvailableAt = new Date('2026-12-09T12:00:00.000Z');
    expect(await teams.removeTeamAvatar({
      captainId: captain.id,
      at: new Date('2026-12-09T11:59:59.999Z'),
    })).toEqual({ refusal: 'avatar-cooldown', availableAt: avatarAvailableAt });
    expect(await teams.removeTeamAvatar({ captainId: captain.id, at: avatarAvailableAt })).toMatchObject({
      avatarChangedAt: avatarAvailableAt,
      avatarUpdatedAt: null,
    });

    const nameAvailableAt = new Date('2026-12-09T12:00:00.001Z');
    const concurrent = await Promise.all([
      teams.renameTeam({ captainId: captain.id, name: 'Équipe une', at: nameAvailableAt }),
      teams.renameTeam({ captainId: captain.id, name: 'Équipe deux', at: nameAvailableAt }),
    ]);
    const isRefusal = (result: unknown) =>
      typeof result === 'object' && result !== null && 'refusal' in result;
    expect(concurrent.filter((result) => !isRefusal(result))).toHaveLength(1);
    expect(concurrent.filter(isRefusal)).toEqual([
      { refusal: 'name-cooldown', availableAt: new Date('2026-12-16T12:00:00.001Z') },
    ]);
  });

  it('programme le sport au lundi suivant 00:00 UTC, quel que soit le fuseau de la session', async () => {
    const farTeams = new PgTeamRepository(farPool);
    const lea = await create('fuseau');
    const teamId = await newTeam(lea.id, 'Fuseau horaire', 'run', farTeams);
    const choose = (sport: ActivityType, week = WEEK) =>
      farTeams.scheduleSport({ captainId: lea.id, sport, week, at: NOW });

    expect(await choose('trail')).toEqual({ current: 'run', next: { sport: 'trail', startsAt: WEEK.end } });
    expect(await choose('swim')).toEqual({ current: 'run', next: { sport: 'swim', startsAt: WEEK.end } });
    const { rows } = await pool.query<{ week: string; sport: string }>(
      `SELECT effective_week::text AS week, activity_type AS sport FROM team_weekly_sports
        WHERE team_id = $1 ORDER BY effective_week`,
      [teamId],
    );
    expect(rows).toEqual([
      { week: '2026-11-30', sport: 'run' },
      { week: '2026-12-07', sport: 'swim' },
    ]);
    expect(await choose('run')).toEqual({ current: 'run', next: null });

    await choose('bike');
    const nextWeek = teamWeek(WEEK.end);
    expect(await farTeams.sportSchedule(teamId, nextWeek.start)).toEqual({ current: 'bike', next: null });
    expect(await choose('trail', nextWeek)).toEqual({
      current: 'bike',
      next: { sport: 'trail', startsAt: nextWeek.end },
    });
    // Le sport de la semaine en cours reste celui d'avant le changement.
    expect(await teams.sportSchedule(teamId, WEEK.start)).toEqual({
      current: 'run',
      next: { sport: 'bike', startsAt: WEEK.end },
    });
  });

  it('cherche les adversaires avec ses filtres avant la limite et échappe les jokers', async () => {
    const [reader, teammate] = [await create('lectrice'), await create('equipiere')];
    await newTeam(reader.id, `Mes ${tag}`);
    await join(reader.id, teammate.id);

    const captainOf = async (name: string, sport: ActivityType = 'run') => {
      const captain = await create(`cap${name.replace(/[^a-z]/gi, '').slice(0, 12)}${randomUUID().slice(0, 4)}`);
      return { captain, teamId: await newTeam(captain.id, name, sport) };
    };
    const rapides = await captainOf(`Club ${tag} Rapides`, 'bike');
    const benched = await create('suspendu');
    await join(rapides.captain.id, benched.id);
    await sanction(benched.id);
    const percent = await captainOf(`100% ${tag}`);
    const percentLookalike = await captainOf(`100X ${tag}`);
    const underscore = await captainOf(`${tag}_Nord`);
    const underscoreLookalike = await captainOf(`${tag}XNord`);
    const blocked = await captainOf(`Bloqué ${tag}`);
    const blocker = await create('bloqueuse');
    await join(blocked.captain.id, blocker.id);
    await moderation.block(teammate.id, blocker.id);
    const closed = await captainOf(`Fermé ${tag}`);
    await teams.leave({ playerId: closed.captain.id, at: NOW });

    const search = async (text: string, limit = 10) =>
      (await teams.searchOpponents(reader.id, text, WEEK.start, limit)).map(({ id }) => id);

    // Ni la sienne, ni l'équipe d'un joueur bloqué par une coéquipière, ni une équipe fermée.
    expect((await search(tag)).sort()).toEqual(
      [rapides.teamId, percent.teamId, percentLookalike.teamId, underscore.teamId, underscoreLookalike.teamId].sort(),
    );
    expect(await search(`100% ${tag}`)).toEqual([percent.teamId]);
    expect(await search(`${tag}_N`)).toEqual([underscore.teamId]);
    expect(await teams.searchOpponents(reader.id, `Club ${tag}`, WEEK.start, 10)).toEqual([
      { id: rapides.teamId, name: `Club ${tag} Rapides`, avatarUrl: null, memberCount: 1, sport: 'bike' },
    ]);

    // Ordre par nom sans tenir compte de la casse, filtre de blocage appliqué avant la limite.
    const alpha = await captainOf(`Ordre ${tag} alpha`);
    const beta = await captainOf(`Ordre ${tag} Beta`);
    const gamma = await captainOf(`Ordre ${tag} gamma`);
    await join(gamma.captain.id, (await create('membretri')).id);
    const first = await captainOf(`Ordre ${tag} aaa`);
    await moderation.block(first.captain.id, reader.id);
    expect(await search(`Ordre ${tag}`, 2)).toEqual([alpha.teamId, beta.teamId]);
    expect(
      (await teams.searchOpponents(reader.id, `Ordre ${tag}`, WEEK.start, 2, 'members')).map(({ id }) => id),
    ).toEqual([gamma.teamId, alpha.teamId]);
    expect(
      (await teams.searchOpponents(reader.id, `Ordre ${tag}`, WEEK.start, 2, 'members', 2)).map(({ id }) => id),
    ).toEqual([beta.teamId]);
  });

  it('relit sous le verrou les refus du capitaine, l’annulation et le refus d’une invitation', async () => {
    const [captain, member, invitee, outsider] = [
      await create('verrou'),
      await create('membreverrou'),
      await create('inviteverrou'),
      await create('dehors'),
    ];
    const teamId = await newTeam(captain.id, 'Sous verrou');
    await join(captain.id, member.id);
    const otherTeam = await newTeam(outsider.id, 'Ailleurs');
    const foreign = await inviteTo(outsider.id, invitee.id);

    const request = (captainId: string, inviteeId: string) => teams.invite({ captainId, inviteeId, at: NOW });
    expect(await request(member.id, invitee.id)).toBe('not-captain');
    expect(await request(invitee.id, member.id)).toBe('no-team');
    expect(await request(captain.id, member.id)).toBe('already-member');
    const invitation = await inviteTo(captain.id, invitee.id);
    expect(await request(captain.id, invitee.id)).toBe('already-invited');
    expect(await teams.scheduleSport({ captainId: member.id, sport: 'bike', week: WEEK, at: NOW })).toBe(
      'not-captain',
    );

    const cancel = (captainId: string, invitationId: string) =>
      teams.cancelInvitation({ captainId, invitationId, at: NOW });
    expect(await cancel(member.id, invitation)).toBe('not-captain');
    expect(await cancel(captain.id, foreign)).toBe('not-found');
    expect(await cancel(captain.id, 'pas-un-uuid')).toBe('not-found');
    expect(await cancel(captain.id, invitation)).toBe('cancelled');
    expect(await cancel(captain.id, invitation)).toBe('not-found');

    const answer = (invitationId: string, hiddenIds: string[] = []) =>
      teams.declineInvitation({ inviteeId: invitee.id, invitationId, hiddenIds, at: NOW });
    expect(await answer(invitation)).toBe('not-found');
    expect(await answer(foreign, [outsider.id])).toBe('not-found');
    expect(await answer(foreign)).toBe('declined');
    expect(await answer(foreign)).toBe('not-found');
    const { rows } = await pool.query<{ status: string; responded_at: Date | null }>(
      'SELECT status, responded_at FROM team_invitations WHERE team_id = ANY($1::uuid[]) ORDER BY status',
      [[teamId, otherTeam]],
    );
    expect(rows).toEqual([
      { status: 'accepted', responded_at: NOW },
      { status: 'cancelled', responded_at: NOW },
      { status: 'declined', responded_at: NOW },
    ]);
  });

  it('écarte avant la limite les invitations d’auteurs masqués et les invités masqués', async () => {
    const invitee = await create('boite');
    const valid = await create('auteurvalide');
    const hidden = await create('auteurbloque');
    const banned = await create('auteurbanni');
    await newTeam(valid.id, 'Auteur valide');
    await newTeam(hidden.id, 'Auteur bloqué');
    await newTeam(banned.id, 'Auteur banni');
    const kept = await inviteTo(valid.id, invitee.id, new Date(NOW.getTime() - HOUR_MS));
    await inviteTo(hidden.id, invitee.id);
    await inviteTo(banned.id, invitee.id);
    await moderation.block(invitee.id, hidden.id);
    await sanction(banned.id);

    const hiddenIds = await moderation.hiddenPlayerIds(invitee.id);
    const received = await teams.listReceivedInvitations(invitee.id, hiddenIds, WEEK.start, 1);
    expect(received.map(({ id }) => id)).toEqual([kept]);
    expect(received[0]?.team).toMatchObject({ name: 'Auteur valide', memberCount: 1, sport: 'run' });

    // Côté capitaine : l'invité banni n'est pas listé, mais occupe sa place.
    const captain = await create('envoyeuse');
    const teamId = await newTeam(captain.id, 'Envoyeuse');
    const [shown, benched] = [await create('invitevisible'), await create('invitebanni')];
    await inviteTo(captain.id, shown.id, new Date(NOW.getTime() - HOUR_MS));
    await inviteTo(captain.id, benched.id);
    await sanction(benched.id);
    const sent = await teams.listSentInvitations(teamId, [], 1);
    expect(sent.map(({ player }) => player.id)).toEqual([shown.id]);
  });
});
