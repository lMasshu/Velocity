import type { RaidSport } from '../ports/raidRepository.js';

export interface RaidDamageProfile {
  baseDamagePerMeter: number;
  referenceSpeedMps: number;
  speedWeight: number;
  endurance: readonly { afterSeconds: number; bonus: number }[];
  ascentDamagePerMeter: number;
  descentPenalty: number;
}

export interface RaidPortion {
  sport: RaidSport;
  distanceM: number;
  durationS: number;
  elevationDeltaM: number;
  priorMovingS: number;
  profile: RaidDamageProfile;
}

export function scoreRaidPortion(portion: RaidPortion): {
  damage: number;
  speedBonus: number;
  enduranceBonus: number;
} {
  const { sport, distanceM, durationS, priorMovingS, profile } = portion;
  if (durationS <= 0 || distanceM <= 0) {
    return { damage: 0, speedBonus: 0, enduranceBonus: 0 };
  }

  const speed = distanceM / durationS;
  const base = distanceM * profile.baseDamagePerMeter;
  const speedBonus = base * Math.max(0, speed / profile.referenceSpeedMps - 1) * profile.speedWeight;
  const end = priorMovingS + durationS;
  let enduranceBonus = 0;
  for (const [index, tier] of profile.endurance.entries()) {
    const from = Math.max(priorMovingS, tier.afterSeconds);
    const to = Math.min(end, profile.endurance[index + 1]?.afterSeconds ?? end);
    enduranceBonus += Math.max(0, to - from) * speed * profile.baseDamagePerMeter * tier.bonus;
  }

  const elevationDelta = sport === 'swim' ? 0 : portion.elevationDeltaM;
  const ascentBonus = Math.max(0, elevationDelta) * profile.ascentDamagePerMeter;
  const descentFactor = elevationDelta < 0 ? 1 - profile.descentPenalty : 1;
  return {
    damage: (base + speedBonus + enduranceBonus + ascentBonus) * descentFactor,
    speedBonus,
    enduranceBonus,
  };
}
