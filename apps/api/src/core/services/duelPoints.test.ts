import { describe, expect, it } from 'vitest';
import { DUEL_MAX_PARTICIPANTS, DUEL_MIN_PARTICIPANTS, type DuelOutcome, type DuelSide } from '../entities/duel.js';
import { duelPoints, duelWinPoints } from './duelPoints.js';

const totals = (challenger: number, challenged: number): Record<DuelSide, number> => ({ challenger, challenged });

describe('points d’équipe d’un duel (#199)', () => {
  it('donne 100 points à la victoire, et 2 de plus par participant au-delà du premier', () => {
    expect(duelWinPoints(1)).toBe(100);
    expect(duelWinPoints(2)).toBe(102);
    expect(duelWinPoints(5)).toBe(108);
  });

  it('donne au perdant une part de 80 % au plus, proportionnelle à son effort', () => {
    expect(duelPoints('challenger', totals(10_000, 5_000), 1)).toEqual({ challenger: 100, challenged: 40 });
    expect(duelPoints('challenged', totals(6_500, 10_002), 2)).toEqual({ challenger: 53, challenged: 102 });
    expect(duelPoints('challenger', totals(10_000, 0), 1)).toEqual({ challenger: 100, challenged: 0 });
  });

  it('garde le perdant sous le gagnant, même à un mètre près', () => {
    expect(duelPoints('challenger', totals(10_001, 10_000), 1)).toEqual({ challenger: 100, challenged: 79 });
    // 110 × 0,8 × 15/22 = 60 tout juste : un calcul en virgule flottante donnerait 59.
    expect(duelPoints('challenger', totals(22_000, 15_000), 6)).toEqual({ challenger: 110, challenged: 60 });
  });

  it('partage la moitié de la victoire en cas d’égalité, et rien à 0 contre 0', () => {
    expect(duelPoints('draw', totals(4_200, 4_200), 1)).toEqual({ challenger: 50, challenged: 50 });
    expect(duelPoints('draw', totals(4_200, 4_200), 3)).toEqual({ challenger: 52, challenged: 52 });
    expect(duelPoints('draw', totals(0, 0), 2)).toEqual({ challenger: 0, challenged: 0 });
  });

  it('respecte l’invariant perdant < gagnant pour tout effectif et tout écart', () => {
    const distances = [0, 1, 999, 5_000, 9_999, 10_000, 123_456];
    for (let count = DUEL_MIN_PARTICIPANTS; count <= DUEL_MAX_PARTICIPANTS; count += 1) {
      for (const loser of distances) {
        for (const winner of distances.filter((value) => value > loser)) {
          const outcomes: [DuelOutcome, Record<DuelSide, number>, DuelSide, DuelSide][] = [
            ['challenger', totals(winner, loser), 'challenger', 'challenged'],
            ['challenged', totals(loser, winner), 'challenged', 'challenger'],
          ];
          for (const [outcome, sides, won, lost] of outcomes) {
            const points = duelPoints(outcome, sides, count);
            expect(points[won]).toBe(duelWinPoints(count));
            expect(points[lost]).toBeGreaterThanOrEqual(0);
            expect(points[lost]).toBeLessThan(points[won]);
          }
        }
      }
    }
  });
});
