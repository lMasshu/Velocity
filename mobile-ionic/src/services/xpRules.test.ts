import { describe, expect, it } from "vitest";
import { estimateOutingXp, levelFactor, type OutingXpInput } from "./xpRules";

function outing(
  activityType: OutingXpInput["activityType"],
  minutes: number,
  km: number,
  elevationGainMeters = 0,
  playerLevel = 1,
): OutingXpInput {
  return {
    activityType,
    durationSeconds: minutes * 60,
    distanceMeters: km * 1000,
    elevationGainMeters,
    playerLevel,
  };
}

// Mêmes cas que apps/api/src/core/services/xpRules.test.ts : l'estimation doit coller au serveur.
describe("estimation de l'XP d'une sortie", () => {
  it("suit le barème au temps actif de l'API", () => {
    expect(estimateOutingXp(outing("run", 30, 3, 20))).toBe(60);
    expect(estimateOutingXp(outing("run", 180, 30))).toBe(360);
    expect(estimateOutingXp(outing("walk", 60, 4))).toBe(90);
    expect(estimateOutingXp(outing("bike", 60, 25))).toBe(90);
    expect(estimateOutingXp(outing("hike", 120, 3, 900))).toBe(300);
    expect(estimateOutingXp(outing("trail", 480, 80, 4000))).toBe(1020);
    expect(estimateOutingXp(outing("trail", 480, 80, 4000, 10))).toBe(680);
  });

  it("réserve le bonus de dénivelé au trail et à la randonnée, plafonné à 60", () => {
    expect(estimateOutingXp(outing("run", 60, 10, 500))).toBe(120);
    expect(estimateOutingXp(outing("trail", 60, 10, 500))).toBe(170);
    expect(estimateOutingXp(outing("trail", 60, 10, 1500))).toBe(180);
  });

  it("VTT et ski de fond ont le bonus de dénivelé", () => {
    expect(estimateOutingXp(outing("mtb", 60, 20, 500))).toBe(170);
    expect(estimateOutingXp(outing("cross-country-ski", 60, 12, 500))).toBe(
      170,
    );
  });

  it("n'accorde rien sans déplacement, sans pénaliser un marcheur très lent", () => {
    expect(estimateOutingXp(outing("hike", 60, 0, 300))).toBe(0);
    expect(estimateOutingXp(outing("walk", 60, 0.05))).toBe(0);
    expect(estimateOutingXp(outing("walk", 60, 0.199))).toBe(0);
    // 1 km en une heure : toutes les minutes comptent.
    expect(estimateOutingXp(outing("walk", 60, 1))).toBe(90);
  });

  it("garde 100 % jusqu'au niveau 5, puis baisse sans descendre sous 30 %", () => {
    expect(levelFactor(1)).toBe(1);
    expect(levelFactor(5)).toBe(1);
    expect(levelFactor(10)).toBeCloseTo(0.67, 2);
    expect(levelFactor(20)).toBeCloseTo(0.4, 2);
    expect(levelFactor(60)).toBe(0.3);
  });
});
