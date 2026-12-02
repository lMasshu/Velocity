import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isRecordableSport,
  LAST_SPORT_KEY,
  paceToSpeedKmh,
  readLastSport,
  RECORDABLE_SPORTS,
  saveLastSport,
  usesSpeed,
} from "./workoutSport";

describe("sports enregistrables par le téléphone", () => {
  it("proposent course, trail, vélo, VTT, marche, randonnée et ski de fond, sans la natation", () => {
    expect(RECORDABLE_SPORTS.map((sport) => sport.label)).toEqual([
      "Course",
      "Trail",
      "Vélo",
      "VTT",
      "Marche",
      "Randonnée",
      "Ski de fond",
    ]);
    expect(isRecordableSport("hike")).toBe(true);
    expect(isRecordableSport("swim")).toBe(false);
    expect(isRecordableSport("ski")).toBe(false);
  });
});

describe("paceToSpeedKmh", () => {
  it("convertit une allure en vitesse", () => {
    expect(paceToSpeedKmh("3:00")).toBe("20,0");
    expect(paceToSpeedKmh("2:30")).toBe("24,0");
    expect(paceToSpeedKmh("6:00")).toBe("10,0");
  });

  it("« -- » quand l'allure n'est pas disponible", () => {
    expect(paceToSpeedKmh("--:--")).toBe("--");
    expect(paceToSpeedKmh("0:00")).toBe("--");
    expect(paceToSpeedKmh("")).toBe("--");
  });
});

describe("sport mémorisé", () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("retrouve le dernier sport choisi, « run » par défaut", () => {
    expect(readLastSport()).toBe("run");
    saveLastSport("bike");
    expect(readLastSport()).toBe("bike");
  });

  it("ignore une valeur inconnue ou un stockage indisponible", () => {
    localStorage.setItem(LAST_SPORT_KEY, "ski");
    expect(readLastSport()).toBe("run");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("stockage bloqué");
    });
    expect(readLastSport()).toBe("run");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("stockage bloqué");
    });
    expect(() => saveLastSport("walk")).not.toThrow();
  });

  it("vélo, VTT et ski de fond s'affichent en vitesse, les sports à pied en allure", () => {
    expect(usesSpeed("bike")).toBe(true);
    expect(usesSpeed("mtb")).toBe(true);
    expect(usesSpeed("cross-country-ski")).toBe(true);
    expect(usesSpeed("trail")).toBe(false);
    expect(usesSpeed("run")).toBe(false);
    expect(usesSpeed("walk")).toBe(false);
    expect(usesSpeed("hike")).toBe(false);
  });
});
