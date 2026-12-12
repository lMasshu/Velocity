import { describe, expect, it } from "vitest";
import { trackElevation, type ElevationTracker } from "./elevationGain";

/** Altitudes relevées chaque seconde ; renvoie le D+ et le D− arrondis. */
function climb(altitudes: number[]): { gain: number; loss: number } {
  let tracker: ElevationTracker | null = null;
  let gain = 0;
  let loss = 0;
  altitudes.forEach((altitude, seconds) => {
    const step = trackElevation(tracker, altitude, seconds);
    tracker = step.tracker;
    gain += step.gainMeters;
    loss += step.lossMeters;
  });
  return { gain: Math.round(gain), loss: Math.round(loss) };
}

describe("trackElevation", () => {
  it("ignore le tremblement du GPS sur du plat", () => {
    const noise = Array.from(
      { length: 120 },
      (_, index) => 100 + [0, 1.5, -1, 2, -1.5, 0.5][index % 6],
    );
    expect(climb(noise)).toEqual({ gain: 0, loss: 0 });
  });

  it("compte une vraie côte et sa descente", () => {
    const up = Array.from({ length: 40 }, (_, index) => 100 + index * 0.5);
    const top = Array.from({ length: 30 }, () => 119.5);
    const down = Array.from({ length: 40 }, (_, index) => 119.5 - index * 0.5);
    const bottom = Array.from({ length: 30 }, () => 100);
    const { gain, loss } = climb([...up, ...top, ...down, ...bottom]);
    // Au plus 2 m (le seuil) de moins que les 19,5 m réels, de chaque côté.
    expect(gain).toBeGreaterThanOrEqual(17);
    expect(gain).toBeLessThanOrEqual(20);
    expect(loss).toBeGreaterThanOrEqual(17);
    expect(loss).toBeLessThanOrEqual(20);
  });

  it("rattrape aussitôt l'altitude après une longue absence de mesure", () => {
    const first = trackElevation(null, 100, 0);
    const later = trackElevation(first.tracker, 110, 120);
    expect(later.gainMeters).toBeCloseTo(10, 3);
  });
});
