import { describe, expect, it } from "vitest";
import type { LeaderboardEntryDto } from "../../services/apiClient";
import {
  isLeaderboardChoice,
  leaderboardFilter,
  leaderboardScore,
  leaderboardSubtitle,
} from "./leaderboardChoice";

const entry = {
  distanceMeters: 42_000,
  progressPoints: 1250,
  contribution: 1234,
} as LeaderboardEntryDto;

describe("leaderboardChoice", () => {
  it("un sport classe sur la distance de ce sport, le reste tous sports confondus", () => {
    expect(leaderboardFilter("bike")).toEqual({
      metric: "distance",
      sport: "bike",
    });
    expect(leaderboardFilter("points")).toEqual({ metric: "points" });
    expect(leaderboardFilter("contribution")).toEqual({
      metric: "contribution",
    });
  });

  it("n'accepte que les sports connus, les points et la contribution", () => {
    expect(isLeaderboardChoice("run")).toBe(true);
    expect(isLeaderboardChoice("contribution")).toBe(true);
    expect(isLeaderboardChoice("vitesse")).toBe(false);
  });

  it("affiche la valeur classée selon le choix", () => {
    expect(leaderboardScore(entry, "run")).toBe("42,0 km");
    expect(leaderboardScore(entry, "contribution")).toBe(
      "1\u202f234\u00a0points",
    );
    expect(leaderboardScore(entry, "points", "short")).toMatch(/pts$/);
  });

  it("nomme le sport dans le sous-titre", () => {
    expect(leaderboardSubtitle("bike")).toBe(
      "Toi et tes amis · Vélo, distance de la semaine",
    );
  });
});
