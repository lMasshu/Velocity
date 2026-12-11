import { describe, expect, it } from "vitest";
import { formatClockDuration } from "./formatClockDuration";

describe("formatClockDuration", () => {
  it("écrit les minutes et les secondes sous l'heure", () => {
    expect(formatClockDuration(245)).toBe("4:05");
    expect(formatClockDuration(0)).toBe("0:00");
    expect(formatClockDuration(2535)).toBe("42:15");
  });

  it("ajoute les heures au-delà, avec les minutes sur deux chiffres", () => {
    expect(formatClockDuration(3723)).toBe("1:02:03");
    expect(formatClockDuration(36_000)).toBe("10:00:00");
  });

  it("arrondit à la seconde avant de découper", () => {
    expect(formatClockDuration(244.4)).toBe("4:04");
    expect(formatClockDuration(59.6)).toBe("1:00");
    expect(formatClockDuration(3599.5)).toBe("1:00:00");
  });

  it("affiche un tiret pour une durée négative ou invalide", () => {
    expect(formatClockDuration(-1)).toBe("–");
    expect(formatClockDuration(Number.NaN)).toBe("–");
    expect(formatClockDuration(Number.POSITIVE_INFINITY)).toBe("–");
  });
});
