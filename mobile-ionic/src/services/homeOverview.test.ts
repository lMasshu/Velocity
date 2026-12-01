import { describe, expect, it } from "vitest";
import type { ActivityDto } from "./apiClient";
import { periodRange } from "./activityStats";
import {
  activityXp,
  greetingName,
  latestActivity,
  weekTotals,
} from "./homeOverview";

function activity(overrides: Partial<ActivityDto> = {}): ActivityDto {
  return {
    id: "a1",
    playerId: "p1",
    activityType: "run",
    startedAt: "2026-12-01T08:00:00",
    endedAt: "2026-12-01T08:30:00",
    durationSeconds: 1800,
    distanceMeters: 5000,
    elevationGainMeters: 20,
    coordinates: [],
    createdAt: "2026-12-01T08:31:00",
    ...overrides,
  };
}

// Mardi 1er décembre 2026 : la semaine va du lundi 30 novembre au lundi 7 décembre.
const WEEK = periodRange("week", new Date(2026, 11, 1, 12));

describe("greetingName", () => {
  it("garde le premier mot du pseudo, avec une majuscule", () => {
    expect(greetingName("mathieu_sueur")).toBe("Mathieu");
    expect(greetingName("Hugo_Bike")).toBe("Hugo");
    expect(greetingName("léa.trail")).toBe("Léa");
    expect(greetingName("test")).toBe("Test");
    expect(greetingName("  Alexis  ")).toBe("Alexis");
  });

  it("rend le pseudo tel quel s'il n'a pas de mot exploitable", () => {
    expect(greetingName("___")).toBe("___");
  });
});

describe("activityXp", () => {
  it("applique le barème du serveur", () => {
    expect(activityXp(5000, 20)).toBe(540);
    expect(activityXp(1234, 0)).toBe(123);
    expect(activityXp(0, 20_000)).toBe(20_000);
    expect(activityXp(-50, -3)).toBe(0);
  });
});

describe("weekTotals", () => {
  it("additionne les sorties envoyées et celles en attente, sans doublon", () => {
    const summaries = [activity({ id: "envoyee" })];
    const local = [
      activity({ id: "envoyee", pendingSync: false }),
      activity({
        id: "hors-ligne",
        pendingSync: true,
        distanceMeters: 3000,
        durationSeconds: 1200,
        elevationGainMeters: 5,
      }),
    ];
    expect(weekTotals(summaries, local, WEEK)).toEqual({
      distanceKm: 8,
      elevationMeters: 25,
      activityCount: 2,
      durationSeconds: 3000,
    });
  });

  it("ignore les sorties refusées et celles d'une autre semaine", () => {
    const local = [
      activity({
        id: "refusee",
        pendingSync: true,
        syncRejection: "Trop rapide",
      }),
      activity({
        id: "ancienne",
        pendingSync: true,
        startedAt: "2026-11-20T08:00:00",
      }),
    ];
    expect(weekTotals([], local, WEEK).activityCount).toBe(0);
  });
});

describe("latestActivity", () => {
  it("renvoie la sortie la plus récente, serveur et appareil confondus", () => {
    const remote = [
      activity({ id: "serveur", startedAt: "2026-11-30T07:00:00" }),
    ];
    const local = [
      activity({
        id: "attente",
        pendingSync: true,
        startedAt: "2026-12-01T18:00:00",
      }),
    ];
    expect(latestActivity(local, remote)?.id).toBe("attente");
  });

  it("préfère la version du serveur à la copie locale d'une même sortie", () => {
    const local = [activity({ id: "a1", pendingSync: true })];
    const remote = [activity({ id: "a1" })];
    expect(latestActivity(local, remote)?.pendingSync).toBeUndefined();
  });

  it("écarte les sorties refusées et renvoie null sans sortie", () => {
    const local = [activity({ id: "refusee", syncRejection: "Trop rapide" })];
    expect(latestActivity(local, [])).toBeNull();
    expect(latestActivity([], [])).toBeNull();
  });
});
