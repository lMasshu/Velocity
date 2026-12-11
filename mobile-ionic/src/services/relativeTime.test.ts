import { describe, expect, it } from "vitest";
import { formatRelativeTime } from "./relativeTime";

// Dates en heure locale : le test ne dépend pas du fuseau de la machine.
const local = (y: number, m: number, d: number, h = 0, min = 0) =>
  new Date(y, m - 1, d, h, min);
// Lundi 30 novembre 2026, 15:00
const NOW = local(2026, 11, 30, 15);
const ago = (date: Date) => formatRelativeTime(date.toISOString(), NOW);

describe("formatRelativeTime", () => {
  it("minutes et heures du jour même", () => {
    expect(ago(new Date(NOW.getTime() - 30_000))).toBe("À l'instant");
    expect(ago(local(2026, 11, 30, 14, 55))).toBe("Il y a 5 min");
    expect(ago(local(2026, 11, 30, 12, 0))).toBe("Il y a 3 h");
  });

  it("hier, puis le nombre de jours", () => {
    expect(ago(local(2026, 11, 29, 23, 30))).toBe("Hier");
    expect(ago(local(2026, 11, 26, 9))).toBe("Il y a 4 jours");
  });

  it("la date au-delà d'une semaine, avec l'année si elle diffère", () => {
    expect(ago(local(2026, 11, 12, 9))).toBe("12 nov.");
    expect(ago(local(2025, 12, 31, 9))).toBe("31 déc. 2025");
  });

  it("chaîne vide pour une date invalide", () => {
    expect(formatRelativeTime("pas une date", NOW)).toBe("");
  });
});
