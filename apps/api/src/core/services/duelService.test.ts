import { describe, expect, it, vi } from 'vitest';
import type { DuelSettlement, IDuelRepository } from '../ports/duelRepository.js';
import type { GameNotification, INotificationRepository } from '../ports/notificationRepository.js';
import { InMemoryActivityRepository } from '../../infrastructure/repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryDuelRepository } from '../../infrastructure/repositories/inMemory/inMemoryDuelRepo.js';
import { InMemoryModerationRepository } from '../../infrastructure/repositories/inMemory/inMemoryModerationRepo.js';
import { InMemoryPlayerRepository } from '../../infrastructure/repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemorySocialRepository } from '../../infrastructure/repositories/inMemory/inMemorySocialRepo.js';
import { InMemoryTeamRepository } from '../../infrastructure/repositories/inMemory/inMemoryTeamRepo.js';
import {
  DUEL_CLOSING_DELAY_MS,
  DUEL_PREPARATION_MS,
  DUEL_PROPOSAL_MS,
  DUEL_SETTLE_BATCH_SIZE,
  duelSchedule,
} from './duelRules.js';
import { DUEL_SETTLE_MAX_BATCHES, DuelService, settleDueDuels } from './duelService.js';
import { TeamService } from './teamService.js';

const NOW = new Date('2026-12-02T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const later = (ms: number, from = NOW) => new Date(from.getTime() + ms);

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
  const recorder = {
    async addGameEvent(recipientId: string, notification: GameNotification, eventKey: string) {
      notified.push({ recipientId, notification, eventKey });
    },
  };
  const notifications = options.notifications ?? recorder;
  const duelRepo = new InMemoryDuelRepository(teams, players, activities, moderation, notifications);
  let clock = NOW;
  const now = () => clock;
  const teamService = new TeamService(teams, players, social, moderation, recorder, { now });
  const service = new DuelService(duelRepo, moderation, notifications, {
    now,
    onNotificationError: options.onNotificationError,
  });

  const newPlayer = async (username: string) =>
    (await players.create({ username, email: `${username}@example.com`, passwordHash: null, auth0Sub: null })).id;

  /** Équipe du capitaine, membres compris (invitations acceptées). */
  const newTeam = async (name: string, captainId: string, memberIds: string[] = []) => {
    const created = await teamService.create(captainId, name, 'run');
    for (const memberId of memberIds) {
      const invitation = await teamService.invite(captainId, memberId);
      await teamService.acceptInvitation(memberId, invitation.id);
    }
    return created.team.id;
  };

  const duelNotifications = () => notified.filter((entry) => entry.notification.type.startsWith('duel_'));

  return {
    activities,
    duelRepo,
    service,
    notified,
    newPlayer,
    newTeam,
    duelNotifications,
    setClock: (date: Date) => {
      clock = date;
    },
  };
}

/** Deux équipes de deux joueurs : Lea et Hugo contre Max et Zoe. */
async function twoTeams(context: ReturnType<typeof setup>) {
  const [lea, hugo, max, zoe] = [
    await context.newPlayer('lea'),
    await context.newPlayer('hugo'),
    await context.newPlayer('max'),
    await context.newPlayer('zoe'),
  ];
  const foulees = await context.newTeam('Les Foulées', lea, [hugo]);
  const rapides = await context.newTeam('Club des Rapides', max, [zoe]);
  return { lea, hugo, max, zoe, foulees, rapides };
}

describe('DuelService', () => {
  it('propose avec 48 h pour répondre et notifie le capitaine défié après l’enregistrement', async () => {
    const context = setup();
    const { lea, max, rapides } = await twoTeams(context);

    const view = await context.service.propose(lea, { opponentTeamId: rapides, sport: 'trail', participantCount: 2 });

    expect(view.state).toEqual({ status: 'proposed', finishedAt: null });
    expect(view.duel).toMatchObject({
      sport: 'trail',
      participantCount: 2,
      createdAt: NOW,
      pendingUntil: later(DUEL_PROPOSAL_MS),
      answeredAt: null,
      schedule: null,
    });
    expect(view.viewerSide).toBe('challenger');
    expect(view.viewerRole).toBe('captain');
    expect(view.lineup).toEqual([]);
    expect(context.duelNotifications()).toEqual([
      {
        recipientId: max,
        notification: { type: 'duel_received', data: { duelId: view.duel.id, teamName: 'Les Foulées' } },
        eventKey: view.duel.id,
      },
    ]);
  });

  it('traduit un refus du dépôt en erreur métier, sans notification', async () => {
    const context = setup();
    const { hugo, rapides } = await twoTeams(context);

    await expect(
      context.service.propose(hugo, { opponentTeamId: rapides, sport: 'run', participantCount: 1 }),
    ).rejects.toMatchObject({ name: 'DuelActionError', refusal: 'not-captain' });
    expect(context.duelNotifications()).toEqual([]);
  });

  it('accepte avec 72 h de préparation, et un refus termine le duel à l’heure de la réponse', async () => {
    const context = setup();
    const { lea, max, foulees, rapides } = await twoTeams(context);
    const accepted = await context.service.propose(lea, { opponentTeamId: rapides, sport: 'run', participantCount: 1 });
    const duplicate = await context.service
      .propose(max, { opponentTeamId: foulees, sport: 'run', participantCount: 1 })
      .catch((error: unknown) => error);
    // Un seul duel engagé par équipe (#199) : Les Foulées ont proposé, l'inverse est refusé.
    expect(duplicate).toMatchObject({ refusal: 'opponent-duel-open' });

    const answeredAt = later(5 * HOUR_MS);
    context.setClock(answeredAt);
    const preparing = await context.service.answer(max, accepted.duel.id, true);
    expect(preparing.state.status).toBe('preparing');
    expect(preparing.duel.answeredAt).toEqual(answeredAt);
    expect(preparing.duel.pendingUntil).toEqual(later(DUEL_PREPARATION_MS, answeredAt));

    await context.service.cancel(lea, accepted.duel.id);
    const second = await context.service.propose(max, { opponentTeamId: foulees, sport: 'run', participantCount: 1 });
    const refused = await context.service.answer(lea, second.duel.id, false);
    expect(refused.state).toEqual({ status: 'declined', finishedAt: answeredAt });
    expect(refused.duel.answeredAt).toEqual(answeredAt);
  });

  it('laisse plusieurs équipes défier la même ; une seule demande acceptée à la fois, réversible', async () => {
    const context = setup();
    const { lea, max, rapides } = await twoTeams(context);
    const sam = await context.newPlayer('sam');
    await context.newTeam('Nord', sam);
    const first = await context.service.propose(lea, { opponentTeamId: rapides, sport: 'run', participantCount: 1 });
    const second = await context.service.propose(sam, { opponentTeamId: rapides, sport: 'run', participantCount: 1 });
    expect(second.state.status).toBe('proposed');

    context.setClock(later(HOUR_MS));
    await context.service.answer(max, first.duel.id, true);
    // L'autre demande reste en attente, mais ne peut pas être acceptée pendant ce duel.
    expect((await context.service.detail(sam, second.duel.id)).state.status).toBe('proposed');
    await expect(context.service.answer(max, second.duel.id, true)).rejects.toMatchObject({
      name: 'DuelActionError',
      refusal: 'team-duel-open',
    });

    // Annuler le duel accepté n'annule que lui : l'autre demande peut alors être acceptée.
    await context.service.cancel(max, first.duel.id);
    const accepted = await context.service.answer(max, second.duel.id, true);
    expect(accepted.state.status).toBe('preparing');
  });

  it('notifie chaque joueur ajouté à la sélection, sauf le capitaine qui sélectionne', async () => {
    const context = setup();
    const { lea, hugo, max, rapides } = await twoTeams(context);
    const { duel } = await context.service.propose(lea, { opponentTeamId: rapides, sport: 'run', participantCount: 2 });
    await context.service.answer(max, duel.id, true);

    const selected = await context.service.replaceSelection(lea, duel.id, [lea, hugo]);
    expect(selected.lineup?.map((entry) => entry.player.id).sort()).toEqual([lea, hugo].sort());
    // Gardé : pas de nouvelle notification ; retiré puis repris : nouvel envoi, dédoublonné par le dépôt.
    await context.service.replaceSelection(lea, duel.id, [lea]);
    await context.service.replaceSelection(lea, duel.id, [lea, hugo]);

    const selections = context.duelNotifications().filter((entry) => entry.notification.type === 'duel_selected');
    expect(selections).toEqual([
      {
        recipientId: hugo,
        notification: { type: 'duel_selected', data: { duelId: duel.id, teamName: 'Club des Rapides' } },
        eventKey: duel.id,
      },
      {
        recipientId: hugo,
        notification: { type: 'duel_selected', data: { duelId: duel.id, teamName: 'Club des Rapides' } },
        eventKey: duel.id,
      },
    ]);
  });

  it('une notification perdue ne fait échouer ni la proposition ni la sélection', async () => {
    const onNotificationError = vi.fn();
    const failing = { addGameEvent: vi.fn().mockRejectedValue(new Error('Notifications indisponibles')) };
    const context = setup({ notifications: failing, onNotificationError });
    const { lea, hugo, max, rapides } = await twoTeams(context);

    const { duel } = await context.service.propose(lea, { opponentTeamId: rapides, sport: 'run', participantCount: 2 });
    await context.service.answer(max, duel.id, true);
    const selected = await context.service.replaceSelection(lea, duel.id, [hugo]);

    expect(selected.counts.challenger).toEqual({ selected: 1, confirmed: 0 });
    expect(onNotificationError).toHaveBeenCalledTimes(2);
  });

  it('démarre à la dernière confirmation, avec 7 jours de compétition puis 24 h de synchronisation', async () => {
    const context = setup();
    const { lea, max, rapides } = await twoTeams(context);
    const { duel } = await context.service.propose(lea, { opponentTeamId: rapides, sport: 'run', participantCount: 1 });
    await context.service.answer(max, duel.id, true);
    await context.service.replaceSelection(lea, duel.id, [lea]);
    await context.service.replaceSelection(max, duel.id, [max]);

    const waiting = await context.service.confirm(lea, duel.id);
    expect(waiting.state.status).toBe('preparing');
    expect(waiting.viewerParticipant?.confirmedAt).toEqual(NOW);

    const startsAt = later(HOUR_MS);
    context.setClock(startsAt);
    const started = await context.service.confirm(max, duel.id);
    expect(started.state.status).toBe('active');
    expect(started.duel.schedule).toEqual(duelSchedule(startsAt));
    expect(started.distances).toEqual({ challenger: 0, challenged: 0, viewer: 0 });
  });

  it('règle à la lecture un duel échu puis le relit : annulé à son échéance, ou clos une minute après la synchronisation', async () => {
    const context = setup();
    const { lea, hugo, max, rapides } = await twoTeams(context);
    const proposed = await context.service.propose(lea, { opponentTeamId: rapides, sport: 'run', participantCount: 1 });

    context.setClock(later(DUEL_PROPOSAL_MS + HOUR_MS));
    const expired = await context.service.detail(hugo, proposed.duel.id);
    expect(expired.state).toEqual({ status: 'cancelled', finishedAt: proposed.duel.pendingUntil });
    // Réglé, pas seulement présenté : le statut enregistré a changé.
    expect(expired.duel.status).toBe('cancelled');

    const { duel } = await context.service.propose(lea, { opponentTeamId: rapides, sport: 'run', participantCount: 1 });
    await context.service.answer(max, duel.id, true);
    await context.service.replaceSelection(lea, duel.id, [lea]);
    await context.service.replaceSelection(max, duel.id, [max]);
    await context.service.confirm(lea, duel.id);
    const started = await context.service.confirm(max, duel.id);
    const schedule = started.duel.schedule;
    if (!schedule) throw new Error('Duel non démarré');

    // Pendant la marge d'une minute après la synchronisation : présenté en synchronisation.
    context.setClock(later(DUEL_CLOSING_DELAY_MS - 1, schedule.syncEndsAt));
    const syncing = await context.service.detail(lea, duel.id);
    expect(syncing.state.status).toBe('syncing');
    expect(syncing.duel.status).toBe('active');

    const closingAt = later(DUEL_CLOSING_DELAY_MS, schedule.syncEndsAt);
    context.setClock(closingAt);
    const closed = await context.service.detail(lea, duel.id);
    expect(closed.state).toEqual({ status: 'closed', finishedAt: closingAt });
    expect(closed.duel.result).toEqual({ challengerDistanceMeters: 0, challengedDistanceMeters: 0, outcome: 'draw', points: { challenger: 0, challenged: 0 } });
    expect(context.duelNotifications().filter((entry) => entry.notification.type === 'duel_closed')).toEqual([
      { recipientId: lea, notification: { type: 'duel_closed', data: { duelId: duel.id } }, eventKey: duel.id },
      { recipientId: max, notification: { type: 'duel_closed', data: { duelId: duel.id } }, eventKey: duel.id },
    ]);
  });

  it('liste les ouverts puis les terminés, et range parmi les terminés un duel hors délai pas encore réglé', async () => {
    const context = setup();
    const { lea, max, foulees, rapides } = await twoTeams(context);
    const [sam, eve] = [await context.newPlayer('sam'), await context.newPlayer('eve')];
    await context.newTeam('Nord', sam);
    await context.newTeam('Sud', eve);

    const declined = await context.service.propose(sam, { opponentTeamId: foulees, sport: 'run', participantCount: 1 });
    await context.service.answer(lea, declined.duel.id, false);
    context.setClock(later(HOUR_MS));
    const overdue = await context.service.propose(lea, { opponentTeamId: rapides, sport: 'run', participantCount: 1 });

    // La proposition à Rapides dépasse son échéance sans être réglée : elle est déjà terminée.
    context.setClock(later(DUEL_PROPOSAL_MS + 2 * HOUR_MS));
    const listed = await context.service.list(lea);
    expect(listed.map((view) => [view.duel.id, view.state.status])).toEqual([
      [overdue.duel.id, 'cancelled'],
      [declined.duel.id, 'declined'],
    ]);
    expect(listed[0]?.state.finishedAt).toEqual(overdue.duel.pendingUntil);

    // Un duel hors délai ne bloque pas l'équipe : une nouvelle proposition passe et se range en tête.
    const open = await context.service.propose(eve, { opponentTeamId: foulees, sport: 'run', participantCount: 1 });
    expect((await context.service.list(lea)).map((view) => [view.duel.id, view.state.status])).toEqual([
      [open.duel.id, 'proposed'],
      [overdue.duel.id, 'cancelled'],
      [declined.duel.id, 'declined'],
    ]);
    expect(await context.service.list(max)).toHaveLength(1);
    expect(await context.service.list(await context.newPlayer('seul'))).toEqual([]);
  });
});

describe('settleDueDuels', () => {
  const settled = (count: number): DuelSettlement => ({
    cancelledIds: Array.from({ length: count }, (_, index) => `annule-${index}`),
    closedIds: [],
  });

  it('relance le règlement tant qu’un lot est plein', async () => {
    const settle = vi
      .fn<IDuelRepository['settle']>()
      .mockResolvedValueOnce(settled(DUEL_SETTLE_BATCH_SIZE))
      .mockResolvedValueOnce({ cancelledIds: [], closedIds: settled(DUEL_SETTLE_BATCH_SIZE).cancelledIds })
      .mockResolvedValueOnce(settled(3));

    const result = await settleDueDuels({ settle }, NOW);

    expect(settle).toHaveBeenCalledTimes(3);
    expect(settle).toHaveBeenCalledWith(NOW);
    expect(result.cancelledIds).toHaveLength(DUEL_SETTLE_BATCH_SIZE + 3);
    expect(result.closedIds).toHaveLength(DUEL_SETTLE_BATCH_SIZE);
  });

  it('s’arrête après un nombre borné de lots pleins', async () => {
    const settle = vi.fn<IDuelRepository['settle']>().mockResolvedValue(settled(DUEL_SETTLE_BATCH_SIZE));

    await settleDueDuels({ settle }, NOW);

    expect(settle).toHaveBeenCalledTimes(DUEL_SETTLE_MAX_BATCHES);
  });
});
