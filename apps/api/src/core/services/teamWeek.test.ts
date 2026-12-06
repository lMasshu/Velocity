import { describe, expect, it } from 'vitest';
import { isTeamWeekActivity, teamWeek } from './teamWeek.js';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const bounds = (now: string) => {
  const week = teamWeek(new Date(now));
  return [week.start.toISOString(), week.end.toISOString()];
};

describe('teamWeek', () => {
  it('commence au lundi 00:00:00.000 UTC pile, borne incluse', () => {
    expect(bounds('2026-11-30T00:00:00.000Z')).toEqual([
      '2026-11-30T00:00:00.000Z',
      '2026-12-07T00:00:00.000Z',
    ]);
  });

  it('garde le dimanche 23:59:59.999 UTC dans la semaine qui finit', () => {
    expect(bounds('2026-12-06T23:59:59.999Z')).toEqual([
      '2026-11-30T00:00:00.000Z',
      '2026-12-07T00:00:00.000Z',
    ]);
    // Une milliseconde plus tard : la semaine suivante commence (fin exclue).
    expect(bounds('2026-12-07T00:00:00.000Z')).toEqual([
      '2026-12-07T00:00:00.000Z',
      '2026-12-14T00:00:00.000Z',
    ]);
  });

  it('suit le calendrier UTC, pas l’heure de Paris', () => {
    // Lundi 00:30 à Paris, encore dimanche en UTC : semaine précédente.
    expect(bounds('2026-11-29T23:30:00.000Z')[0]).toBe('2026-11-23T00:00:00.000Z');
    // Milieu de semaine et changement de mois.
    expect(bounds('2026-12-02T12:00:00.000Z')[0]).toBe('2026-11-30T00:00:00.000Z');
  });

  it('ignore le passage à l’heure d’été européenne (29 mars 2026, 01:00 UTC)', () => {
    for (const now of ['2026-03-29T00:59:59.999Z', '2026-03-29T01:00:00.000Z']) {
      expect(bounds(now)).toEqual(['2026-03-23T00:00:00.000Z', '2026-03-30T00:00:00.000Z']);
    }
    const week = teamWeek(new Date('2026-03-25T08:00:00.000Z'));
    expect(week.end.getTime() - week.start.getTime()).toBe(WEEK_MS);
  });

  it('ignore le retour à l’heure d’hiver (25 octobre 2026, 01:00 UTC)', () => {
    for (const now of ['2026-10-25T00:59:59.999Z', '2026-10-25T01:00:00.000Z']) {
      expect(bounds(now)).toEqual(['2026-10-19T00:00:00.000Z', '2026-10-26T00:00:00.000Z']);
    }
    const week = teamWeek(new Date('2026-10-21T08:00:00.000Z'));
    expect(week.end.getTime() - week.start.getTime()).toBe(WEEK_MS);
  });

  it('refuse une date invalide', () => {
    expect(() => teamWeek(new Date(Number.NaN))).toThrow(RangeError);
  });
});

describe('isTeamWeekActivity', () => {
  const week = teamWeek(new Date('2026-12-02T12:00:00.000Z'));
  const run = (startedAt: string) => ({ activityType: 'run' as const, startedAt: new Date(startedAt) });

  it('compte une sortie du sport de la semaine commencée dans [lundi, lundi suivant[', () => {
    expect(isTeamWeekActivity(run('2026-11-30T00:00:00.000Z'), 'run', week)).toBe(true);
    expect(isTeamWeekActivity(run('2026-12-06T23:59:59.999Z'), 'run', week)).toBe(true);
  });

  it('écarte les sorties hors semaine et hors sport', () => {
    expect(isTeamWeekActivity(run('2026-11-29T23:59:59.999Z'), 'run', week)).toBe(false);
    expect(isTeamWeekActivity(run('2026-12-07T00:00:00.000Z'), 'run', week)).toBe(false);
    // Sport exact : un trail ne compte pas pour une semaine de course.
    expect(
      isTeamWeekActivity({ activityType: 'trail', startedAt: new Date('2026-12-02T08:00:00Z') }, 'run', week),
    ).toBe(false);
  });
});
