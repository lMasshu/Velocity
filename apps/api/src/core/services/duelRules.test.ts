import { describe, expect, it } from 'vitest';
import type { Duel, DuelParticipant, DuelViewStatus } from '../entities/duel.js';
import {
  DUEL_CLOSING_DELAY_MS,
  DUEL_COMPETITION_MS,
  DUEL_PREPARATION_MS,
  DUEL_PROPOSAL_MS,
  DUEL_SYNC_MS,
  deriveDuelState,
  duelClosesAt,
  duelClosingCutoff,
  duelOutcome,
  duelSchedule,
  duelWinnerTeamId,
  isDuelDue,
  isDuelEligible,
  isOpenDuelStatus,
  opposingSide,
  preparationDeadline,
  proposalDeadline,
  scoreDuel,
  storedDistanceMeters,
  type DuelActivity,
} from './duelRules.js';

const HOUR_MS = 60 * 60 * 1000;
const at = (iso: string) => new Date(iso);
const shift = (date: Date, ms: number) => new Date(date.getTime() + ms);

const STARTS_AT = at('2026-12-05T10:00:00.000Z');
const SCHEDULE = duelSchedule(STARTS_AT);
const PENDING_UNTIL = at('2026-12-07T10:00:00.000Z');

function duel(overrides: Partial<Duel> = {}): Duel {
  return {
    id: 'duel-1',
    challengerTeamId: 'team-a',
    challengedTeamId: 'team-b',
    sport: 'run',
    participantCount: 2,
    status: 'active',
    createdAt: at('2026-12-01T10:00:00.000Z'),
    pendingUntil: PENDING_UNTIL,
    answeredAt: at('2026-12-02T10:00:00.000Z'),
    schedule: SCHEDULE,
    finishedAt: null,
    result: null,
    awardsPoints: true,
    ...overrides,
  };
}

function participant(
  playerId: string,
  side: DuelParticipant['side'],
  confirmed = true,
): DuelParticipant {
  return {
    duelId: 'duel-1',
    playerId,
    side,
    selectedAt: at('2026-12-03T10:00:00.000Z'),
    confirmedAt: confirmed ? at('2026-12-04T10:00:00.000Z') : null,
    distanceMeters: null,
  };
}

/** Sortie valide par défaut : course de Lea, en pleine compétition, reçue tout de suite. */
function activity(overrides: Partial<DuelActivity> = {}): DuelActivity {
  return {
    playerId: 'lea',
    activityType: 'run',
    startedAt: at('2026-12-06T08:00:00.000Z'),
    createdAt: at('2026-12-06T09:00:00.000Z'),
    distanceMeters: 5000,
    isSimulated: false,
    ...overrides,
  };
}

describe('délais et bornes', () => {
  it('donne 48 h pour répondre et 72 h pour se préparer', () => {
    const now = at('2026-12-05T21:30:00.000Z');
    expect(proposalDeadline(now).getTime() - now.getTime()).toBe(48 * HOUR_MS);
    expect(preparationDeadline(now).getTime() - now.getTime()).toBe(72 * HOUR_MS);
    expect(DUEL_PROPOSAL_MS).toBe(48 * HOUR_MS);
    expect(DUEL_PREPARATION_MS).toBe(72 * HOUR_MS);
  });

  it('fixe 7 jours de compétition, puis 24 h de synchronisation, depuis le départ', () => {
    expect(SCHEDULE).toEqual({
      startsAt: STARTS_AT,
      competitionEndsAt: at('2026-12-12T10:00:00.000Z'),
      syncEndsAt: at('2026-12-13T10:00:00.000Z'),
    });
    expect(DUEL_COMPETITION_MS).toBe(7 * 24 * HOUR_MS);
    expect(DUEL_SYNC_MS).toBe(24 * HOUR_MS);
  });

  it('compte 168 h exactes autour du passage à l’heure d’été', () => {
    // Samedi 28 mars 2026, 10 h à Paris : fin le samedi suivant à 11 h, heure de Paris.
    const schedule = duelSchedule(at('2026-03-28T09:00:00.000Z'));
    expect(schedule.competitionEndsAt.toISOString()).toBe('2026-04-04T09:00:00.000Z');
    expect(schedule.syncEndsAt.toISOString()).toBe('2026-04-05T09:00:00.000Z');
  });

  it('clôt une minute après la fin de la synchronisation', () => {
    expect(duelClosesAt(SCHEDULE)).toEqual(shift(SCHEDULE.syncEndsAt, DUEL_CLOSING_DELAY_MS));
    expect(DUEL_CLOSING_DELAY_MS).toBe(60_000);
    // Limite de la requête : sync_ends_at <= cutoff équivaut à duelClosesAt <= at.
    const closesAt = duelClosesAt(SCHEDULE);
    expect(duelClosingCutoff(closesAt)).toEqual(SCHEDULE.syncEndsAt);
    expect(duelClosingCutoff(shift(closesAt, -1)).getTime()).toBeLessThan(SCHEDULE.syncEndsAt.getTime());
  });
});

describe('statut présenté', () => {
  it('annule une proposition ou une préparation à son délai, pas avant', () => {
    for (const status of ['proposed', 'preparing'] as const) {
      const pending = duel({ status, schedule: null });
      expect(deriveDuelState(pending, shift(PENDING_UNTIL, -1))).toEqual({ status, finishedAt: null });
      expect(deriveDuelState(pending, PENDING_UNTIL)).toEqual({
        status: 'cancelled',
        finishedAt: PENDING_UNTIL,
      });
    }
  });

  it('passe en synchronisation à la fin de la compétition et y reste jusqu’à la clôture', () => {
    const active = duel();
    expect(deriveDuelState(active, STARTS_AT).status).toBe('active');
    expect(deriveDuelState(active, shift(SCHEDULE.competitionEndsAt, -1)).status).toBe('active');
    expect(deriveDuelState(active, SCHEDULE.competitionEndsAt)).toEqual({
      status: 'syncing',
      finishedAt: null,
    });
    expect(deriveDuelState(active, SCHEDULE.syncEndsAt).status).toBe('syncing');
    // Échu mais pas encore réglé : toujours en synchronisation, jamais clos par la lecture.
    expect(deriveDuelState(active, shift(duelClosesAt(SCHEDULE), HOUR_MS)).status).toBe('syncing');
  });

  it('garde le statut et la date de fin d’un duel terminé', () => {
    const finishedAt = at('2026-12-13T10:01:00.000Z');
    for (const status of ['closed', 'declined', 'cancelled'] as const) {
      expect(deriveDuelState(duel({ status, finishedAt }), finishedAt)).toEqual({ status, finishedAt });
    }
  });

  it('range les statuts ouverts et terminés', () => {
    const open: DuelViewStatus[] = ['proposed', 'preparing', 'active', 'syncing'];
    const finished: DuelViewStatus[] = ['closed', 'declined', 'cancelled'];
    expect(open.every(isOpenDuelStatus)).toBe(true);
    expect(finished.some(isOpenDuelStatus)).toBe(false);
  });
});

describe('duels à régler', () => {
  it('règle une proposition ou une préparation à son délai', () => {
    for (const status of ['proposed', 'preparing'] as const) {
      const pending = duel({ status, schedule: null });
      expect(isDuelDue(pending, shift(PENDING_UNTIL, -1))).toBe(false);
      expect(isDuelDue(pending, PENDING_UNTIL)).toBe(true);
    }
  });

  it('clôt un duel en cours une minute après la synchronisation', () => {
    const closesAt = duelClosesAt(SCHEDULE);
    expect(isDuelDue(duel(), SCHEDULE.syncEndsAt)).toBe(false);
    expect(isDuelDue(duel(), shift(closesAt, -1))).toBe(false);
    expect(isDuelDue(duel(), closesAt)).toBe(true);
  });

  it('ne règle jamais un duel terminé', () => {
    for (const status of ['closed', 'declined', 'cancelled'] as const) {
      expect(isDuelDue(duel({ status }), at('2030-01-01T00:00:00.000Z'))).toBe(false);
    }
  });
});

describe('issue', () => {
  it('déclare l’égalité au mètre près, 0 contre 0 compris', () => {
    expect(duelOutcome(0, 0)).toBe('draw');
    expect(duelOutcome(12_345, 12_345)).toBe('draw');
  });

  it('donne la victoire au plus grand total, même d’un mètre', () => {
    expect(duelOutcome(12_346, 12_345)).toBe('challenger');
    expect(duelOutcome(12_345, 12_346)).toBe('challenged');
    expect(duelOutcome(0, 1)).toBe('challenged');
  });

  it('désigne la même équipe gagnante pour les deux côtés', () => {
    const result = (outcome: 'challenger' | 'challenged' | 'draw') => ({
      challengerDistanceMeters: 2,
      challengedDistanceMeters: 1,
      outcome,
      points: null,
    });
    expect(duelWinnerTeamId(duel({ status: 'closed', result: result('challenger') }))).toBe('team-a');
    expect(duelWinnerTeamId(duel({ status: 'closed', result: result('challenged') }))).toBe('team-b');
    expect(duelWinnerTeamId(duel({ status: 'closed', result: result('draw') }))).toBeNull();
    expect(duelWinnerTeamId(duel())).toBeNull();
    expect(opposingSide('challenger')).toBe('challenged');
    expect(opposingSide('challenged')).toBe('challenger');
  });
});

describe('sorties qui comptent', () => {
  const participants = [participant('lea', 'challenger'), participant('hugo', 'challenged')];

  it('compte une sortie du sport, commencée pendant la compétition et reçue à temps', () => {
    expect(isDuelEligible(activity(), duel(), participants)).toBe(true);
  });

  it('inclut le départ et exclut la fin de la compétition', () => {
    expect(isDuelEligible(activity({ startedAt: STARTS_AT }), duel(), participants)).toBe(true);
    expect(isDuelEligible(activity({ startedAt: shift(STARTS_AT, -1) }), duel(), participants)).toBe(false);
    const lastMoment = shift(SCHEDULE.competitionEndsAt, -1);
    expect(isDuelEligible(activity({ startedAt: lastMoment }), duel(), participants)).toBe(true);
    expect(
      isDuelEligible(activity({ startedAt: SCHEDULE.competitionEndsAt }), duel(), participants),
    ).toBe(false);
  });

  it('accepte une sortie hors ligne reçue pendant la synchronisation, pas après', () => {
    const lateRun = { startedAt: shift(SCHEDULE.competitionEndsAt, -HOUR_MS) };
    const justInTime = activity({ ...lateRun, createdAt: shift(SCHEDULE.syncEndsAt, -1) });
    expect(isDuelEligible(justInTime, duel(), participants)).toBe(true);
    const tooLate = activity({ ...lateRun, createdAt: SCHEDULE.syncEndsAt });
    expect(isDuelEligible(tooLate, duel(), participants)).toBe(false);
  });

  it('écarte une sortie simulée (#199)', () => {
    expect(isDuelEligible(activity({ isSimulated: true }), duel(), participants)).toBe(false);
  });

  it('écarte une sortie d’un autre sport', () => {
    expect(isDuelEligible(activity({ activityType: 'trail' }), duel(), participants)).toBe(false);
  });

  it('écarte un joueur hors liste ou sélectionné sans confirmation', () => {
    expect(isDuelEligible(activity({ playerId: 'intrus' }), duel(), participants)).toBe(false);
    expect(isDuelEligible(activity(), duel(), [participant('lea', 'challenger', false)])).toBe(false);
  });

  it('ne compte rien pour un duel pas encore démarré', () => {
    expect(isDuelEligible(activity(), duel({ status: 'preparing', schedule: null }), participants)).toBe(
      false,
    );
  });
});

describe('score', () => {
  it('arrondit chaque sortie comme PostgreSQL avant de sommer', () => {
    expect(storedDistanceMeters(1000.4)).toBe(1000);
    expect(storedDistanceMeters(1000.5)).toBe(1001);
    const { totals } = scoreDuel(duel(), [participant('lea', 'challenger')], [
      activity({ distanceMeters: 1000.5 }),
      activity({ distanceMeters: 1000.5, startedAt: at('2026-12-07T08:00:00.000Z') }),
    ]);
    expect(totals.challenger).toBe(2002);
  });

  it('additionne les contributions de chaque côté et ignore les sorties qui ne comptent pas', () => {
    const participants = [
      participant('lea', 'challenger'),
      participant('zoe', 'challenger'),
      participant('hugo', 'challenged'),
      participant('remplacant', 'challenged', false),
    ];
    const score = scoreDuel(duel(), participants, [
      activity({ playerId: 'lea', distanceMeters: 5000 }),
      activity({ playerId: 'lea', distanceMeters: 3000, startedAt: at('2026-12-08T08:00:00.000Z') }),
      activity({ playerId: 'hugo', distanceMeters: 6000 }),
      activity({ playerId: 'hugo', activityType: 'bike', distanceMeters: 40_000 }),
      activity({ playerId: 'remplacant', distanceMeters: 9000 }),
      activity({ playerId: 'intrus', distanceMeters: 9000 }),
    ]);
    expect(score.totals).toEqual({ challenger: 8000, challenged: 6000 });
    expect([...score.contributions]).toEqual([
      ['lea', 8000],
      ['zoe', 0],
      ['hugo', 6000],
    ]);
  });

  it('donne 0 contre 0 sans aucune sortie', () => {
    const score = scoreDuel(duel(), [participant('lea', 'challenger'), participant('hugo', 'challenged')], []);
    expect(score.totals).toEqual({ challenger: 0, challenged: 0 });
    expect(duelOutcome(score.totals.challenger, score.totals.challenged)).toBe('draw');
  });
});
