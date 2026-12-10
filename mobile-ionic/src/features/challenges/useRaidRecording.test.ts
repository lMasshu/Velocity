import { expect, it } from "vitest";
import { raidSportFor } from "./useRaidRecording";

it("ramène chaque sport au sport de raid qui le compte, ou à aucun", () => {
  expect(raidSportFor("run")).toBe("run");
  expect(raidSportFor("trail")).toBe("run");
  expect(raidSportFor("cross-country-ski")).toBe("run");
  expect(raidSportFor("bike")).toBe("bike");
  expect(raidSportFor("mtb")).toBe("bike");
  expect(raidSportFor("swim")).toBe("swim");
  expect(raidSportFor("walk")).toBeNull();
});
