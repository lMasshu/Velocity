import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { GameNotification, INotificationRepository } from '../ports/notificationRepository.js';
import { InMemoryActivityRepository } from '../../infrastructure/repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryModerationRepository } from '../../infrastructure/repositories/inMemory/inMemoryModerationRepo.js';
import { InMemoryPlayerRepository } from '../../infrastructure/repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemorySocialRepository } from '../../infrastructure/repositories/inMemory/inMemorySocialRepo.js';
import { InMemoryTeamRepository } from '../../infrastructure/repositories/inMemory/inMemoryTeamRepo.js';
import { TeamService } from './teamService.js';

/** Un mercredi : semaine d'équipe du lundi 30 novembre au lundi 7 décembre 2026 (UTC). */
const NOW = new Date('2026-12-02T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const TEAM_PROFILE_PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PROFILE_COOLDOWN_END = new Date('2026-12-09T12:00:00.000Z');

interface Notified {
  recipientId: string;
  notification: GameNotification;
  eventKey: string;
}

function setup(
  options: {
    notifications?: Pick<INotificationRepository, 'addGameEvent'>;
    onNotificationError?: (error: unknown) => void;
  } = {},
) {
  const players = new InMemoryPlayerRepository();
  const activities = new InMemoryActivityRepository();
  const social = new InMemorySocialRepository(players, activities);
  const moderation = new InMemoryModerationRepository(players, social);
  const teams = new InMemoryTeamRepository(players, activities, social, moderation);
  const notified: Notified[] = [];
  const notifications = options.notifications ?? {
    async addGameEvent(recipientId: string, notification: GameNotification, eventKey: string) {
      notified.push({ recipientId, notification, eventKey });
    },
  };
  let clock = NOW;
  const service = new TeamService(teams, players, social, moderation, notifications, {
    now: () => clock,
    onNotificationError: options.onNotificationError,
  });

  const newPlayer = async (username: string) =>
    (
      await players.create({
        username,
        email: `${username}@example.com`,
        passwordHash: null,
        auth0Sub: null,
      })
    ).id;

  /** Invitation acceptée : le joueur rejoint l'équipe du capitaine. */
  const join = async (captainId: string, playerId: string) => {
    const invitation = await service.invite(captainId, playerId);
    await service.acceptInvitation(playerId, invitation.id);
  };

  const setClock = (date: Date) => {
    clock = date;
  };

  return { players, social, teams, service, notified, newPlayer, join, setClock };
}

describe('TeamService', () => {
  it('autorise la première modification du nom puis applique le délai glissant exact sans bloquer un no-op', async () => {
    const { service, newPlayer, setClock } = setup();
    const lea = await newPlayer('lea');
    await service.create(lea, 'Les Foulées', 'run');

    const renamed = await service.renameTeam(lea, 'Les Accélérés');
    expect(renamed.team.name).toBe('Les Accélérés');
    expect(renamed.nameEditableAt).toEqual(PROFILE_COOLDOWN_END);

    setClock(new Date(NOW.getTime() + 1));
    const unchanged = await service.renameTeam(lea, 'Les Accélérés');
    expect(unchanged.team.name).toBe('Les Accélérés');
    expect(unchanged.nameEditableAt).toEqual(PROFILE_COOLDOWN_END);

    setClock(new Date('2026-12-09T11:59:59.999Z'));
    await expect(service.renameTeam(lea, 'Les Relais')).rejects.toMatchObject({
      name: 'TeamProfileCooldownError',
      field: 'name',
      availableAt: PROFILE_COOLDOWN_END,
    });

    setClock(PROFILE_COOLDOWN_END);
    const available = await service.renameTeam(lea, 'Les Relais');
    expect(available.team.name).toBe('Les Relais');
    expect(available.nameEditableAt).toEqual(new Date('2026-12-16T12:00:00.000Z'));
  });

  it('garde le délai de la photo indépendant et consomme le délai lors de son retrait', async () => {
    const { service, newPlayer, setClock } = setup();
    const lea = await newPlayer('lea');
    const created = await service.create(lea, 'Les Foulées', 'run');

    const withPhoto = await service.uploadTeamAvatar(lea, TEAM_PROFILE_PNG_1PX);
    expect(withPhoto.avatarEditableAt).toEqual(PROFILE_COOLDOWN_END);
    expect(withPhoto.nameEditableAt).toBeNull();
    expect(await service.publicProfile(lea, created.team.id)).toMatchObject({
      avatarUrl: expect.stringMatching(new RegExp(`^/api/teams/${created.team.id}/avatar\\?v=\\d+$`)),
    });

    setClock(new Date(NOW.getTime() + 1));
    const renamed = await service.renameTeam(lea, 'Les Accélérés');
    expect(renamed.nameEditableAt).toEqual(new Date('2026-12-09T12:00:00.001Z'));
    expect(renamed.avatarEditableAt).toEqual(PROFILE_COOLDOWN_END);

    setClock(PROFILE_COOLDOWN_END);
    const withoutPhoto = await service.removeTeamAvatar(lea);
    expect(withoutPhoto.team.avatarUpdatedAt).toBeNull();
    expect(withoutPhoto.avatarEditableAt).toEqual(new Date('2026-12-16T12:00:00.000Z'));

    setClock(new Date('2026-12-16T11:59:59.999Z'));
    await expect(service.uploadTeamAvatar(lea, TEAM_PROFILE_PNG_1PX)).rejects.toMatchObject({
      name: 'TeamProfileCooldownError',
      field: 'avatar',
      availableAt: new Date('2026-12-16T12:00:00.000Z'),
    });
  });

  it('sérialise deux renommages simultanés et revalide le rôle de capitaine', async () => {
    const { service, newPlayer, join } = setup();
    const lea = await newPlayer('lea');
    const hugo = await newPlayer('hugo');
    await service.create(lea, 'Les Foulées', 'run');
    await join(lea, hugo);

    const results = await Promise.allSettled([
      service.renameTeam(lea, 'Les Accélérés'),
      service.renameTeam(lea, 'Les Relais'),
    ]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(({ status }) => status === 'rejected')).toMatchObject([
      { reason: { name: 'TeamProfileCooldownError', field: 'name' } },
    ]);
    await expect(service.renameTeam(hugo, 'Les Membres')).rejects.toMatchObject({ refusal: 'not-captain' });
  });

  it('refuse un nom invalide et un compte disparu', async () => {
    const { service } = setup();
    await expect(service.create(randomUUID(), '  ab  ', 'run')).rejects.toMatchObject({
      refusal: 'invalid-team-name',
    });
    await expect(service.create(randomUUID(), 'Les Foulées', 'run')).rejects.toMatchObject({
      refusal: 'unknown-account',
    });
  });

  it('crée une équipe sans annuler les invitations reçues, dont l’acceptation est alors refusée', async () => {
    const { service, newPlayer } = setup();
    const [lea, max] = [await newPlayer('lea'), await newPlayer('max')];
    await service.create(lea, 'Les Foulées', 'run');
    const invitation = await service.invite(lea, max);

    await service.create(max, 'Club des Rapides', 'bike');
    expect((await service.receivedInvitations(max)).map(({ id }) => id)).toEqual([invitation.id]);
    await expect(service.acceptInvitation(max, invitation.id)).rejects.toMatchObject({
      refusal: 'already-in-team',
    });
  });

  it('ne lit jamais la distance d’un compte privé dont le lecteur n’est pas ami réciproque', async () => {
    const { service, teams, players, social, newPlayer, join } = setup();
    const [lea, hugo, zoe] = [await newPlayer('lea'), await newPlayer('hugo'), await newPlayer('zoe')];
    await service.create(lea, 'Les Foulées', 'run');
    await join(lea, hugo);
    await join(lea, zoe);
    await players.updateAccountVisibility(zoe, 'private');
    // Hugo suit Zoe sans être suivi en retour : abonné, pas ami réciproque.
    await social.follow(hugo, zoe);
    const read = vi.spyOn(teams, 'weeklyDistances');

    const board = await service.leaderboard(hugo);
    expect([...read.mock.calls[0][0]].sort()).toEqual([hugo, lea].sort());
    expect(board.unranked.map(({ player }) => player.id)).toEqual([zoe]);
    expect(board.entries.map(({ player }) => player.id).sort()).toEqual([hugo, lea].sort());

    await social.follow(zoe, hugo);
    const friends = await service.leaderboard(hugo);
    expect([...read.mock.calls[1][0]].sort()).toEqual([hugo, lea, zoe].sort());
    expect(friends.unranked).toEqual([]);
  });

  it('notifie l’invité après l’enregistrement, sans faire échouer l’invitation', async () => {
    const working = setup();
    const [lea, max] = [await working.newPlayer('lea'), await working.newPlayer('max')];
    await working.service.create(lea, 'Les Foulées', 'run');
    const invitation = await working.service.invite(lea, max);
    expect(working.notified).toEqual([
      {
        recipientId: max,
        notification: { type: 'team_invitation', data: { invitationId: invitation.id, teamName: 'Les Foulées' } },
        eventKey: invitation.id,
      },
    ]);

    const errors: unknown[] = [];
    const failing = setup({
      notifications: {
        async addGameEvent() {
          throw new Error('Base des notifications indisponible');
        },
      },
      onNotificationError: (error) => errors.push(error),
    });
    const [sam, ana] = [await failing.newPlayer('sam'), await failing.newPlayer('ana')];
    await failing.service.create(sam, 'Club des Rapides', 'bike');
    const kept = await failing.service.invite(sam, ana);
    expect(errors).toHaveLength(1);
    expect((await failing.service.receivedInvitations(ana)).map(({ id }) => id)).toEqual([kept.id]);
  });

  it('prévient le dépôt des duels des retraits, départs et fermetures, à l’heure de l’action', async () => {
    const { service, teams, newPlayer, join, setClock } = setup();
    const events: string[] = [];
    teams.useDuelHooks({
      memberLeft: (teamId, playerId, at) => events.push(`départ ${teamId} ${playerId} ${at.toISOString()}`),
      teamClosed: (teamId, at) => events.push(`fermeture ${teamId} ${at.toISOString()}`),
      pointsAwarded: () => [],
      hasOpenDuel: () => false,
    });
    const [lea, hugo, ines] = [await newPlayer('lea'), await newPlayer('hugo'), await newPlayer('ines')];
    const { team } = await service.create(lea, 'Les Foulées', 'run');
    await join(lea, hugo);
    await join(lea, ines);

    const removedAt = new Date(NOW.getTime() + HOUR_MS);
    setClock(removedAt);
    await service.removeMember(lea, hugo);
    const leftAt = new Date(NOW.getTime() + 2 * HOUR_MS);
    setClock(leftAt);
    expect(await service.leave(lea)).toBe('left');
    const closedAt = new Date(NOW.getTime() + 3 * HOUR_MS);
    setClock(closedAt);
    expect(await service.leave(ines)).toBe('closed');

    expect(events).toEqual([
      `départ ${team.id} ${hugo} ${removedAt.toISOString()}`,
      `départ ${team.id} ${lea} ${leftAt.toISOString()}`,
      `départ ${team.id} ${ines} ${closedAt.toISOString()}`,
      `fermeture ${team.id} ${closedAt.toISOString()}`,
    ]);
    expect(teams.teamById(team.id)?.closedAt).toEqual(closedAt);
    expect(teams.memberIdsOf(team.id)).toEqual([]);
    await expect(service.leave(ines)).rejects.toMatchObject({ refusal: 'no-team' });
  });

  it('donne le rôle au plus ancien membre non sanctionné, sinon au plus ancien', async () => {
    const { service, teams, players, newPlayer, join, setClock } = setup();
    const [lea, hugo, ines] = [await newPlayer('lea'), await newPlayer('hugo'), await newPlayer('ines')];
    await service.create(lea, 'Les Foulées', 'run');
    setClock(new Date(NOW.getTime() + HOUR_MS));
    await join(lea, hugo);
    setClock(new Date(NOW.getTime() + 2 * HOUR_MS));
    await join(lea, ines);

    players.setModerationStatus(hugo, 'banned');
    await service.leave(lea);
    expect(teams.membershipOf(ines)?.role).toBe('captain');

    // Il ne reste que Hugo, sanctionné : il hérite quand même du rôle.
    await service.leave(ines);
    expect(teams.membershipOf(hugo)?.role).toBe('captain');
  });

  it('garde le sport de la création quand l’horloge recule d’une semaine', async () => {
    const { service, newPlayer, setClock } = setup();
    const lea = await newPlayer('lea');
    setClock(new Date('2026-12-07T00:00:01.000Z'));
    await service.create(lea, 'Les Foulées', 'trail');

    // Une autre instance, en retard d'une seconde, est encore dans la semaine précédente.
    setClock(new Date('2026-12-06T23:59:59.000Z'));
    expect((await service.myTeam(lea))?.sport).toEqual({ current: 'trail', next: null });
    expect(await service.scheduleSport(lea, 'trail')).toEqual({ current: 'trail', next: null });
    expect((await service.leaderboard(lea)).sport).toBe('trail');
  });
});
