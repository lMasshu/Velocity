import { describe, expect, it } from 'vitest';
import { scoreRaidPortion } from './raidDamage.js';

const profile = {
  baseDamagePerMeter: 0.1,
  referenceSpeedMps: 3,
  speedWeight: 1,
  endurance: [{ afterSeconds: 10, bonus: 0.5 }],
  ascentDamagePerMeter: 1,
  descentPenalty: 0.05,
};
const input = { sport: 'run' as const, elevationDeltaM: 0, priorMovingS: 0, profile };

describe('calcul des dégâts du raid', () => {
  it('pondère le bonus vitesse par la durée à vitesse constante', () => {
    const speed = 20 / 3.6;
    const short = scoreRaidPortion({ ...input, durationS: 5, distanceM: speed * 5 });
    const long = scoreRaidPortion({ ...input, durationS: 30, distanceM: speed * 30 });
    expect(long.speedBonus).toBeCloseTo(short.speedBonus * 6);
  });

  it('applique un nouveau palier aux seules secondes suivantes', () => {
    expect(scoreRaidPortion({ ...input, durationS: 4, distanceM: 12, priorMovingS: 8 }).enduranceBonus)
      .toBeCloseTo(0.3);
  });

  it('ignore le dénivelé en natation', () => {
    const swim = { ...input, sport: 'swim' as const, durationS: 10, distanceM: 20 };
    expect(scoreRaidPortion({ ...swim, elevationDeltaM: 5 })).toEqual(scoreRaidPortion(swim));
  });

  it('réduit légèrement les dégâts d’une portion en descente', () => {
    const portion = { ...input, durationS: 5, distanceM: 15 };
    expect(scoreRaidPortion({ ...portion, elevationDeltaM: -3 }).damage)
      .toBeCloseTo(scoreRaidPortion(portion).damage * 0.95);
  });
});
