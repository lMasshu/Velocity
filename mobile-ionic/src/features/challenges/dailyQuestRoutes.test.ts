import { afterEach, describe, expect, it, vi } from "vitest";
import { findDailyQuestRoute } from "./dailyQuestRoutes";
import * as generator from "../../services/questGenerator";
import type { GeneratedQuest } from "../../services/questGenerator";
import * as directions from "../../services/mapboxDirections";

const origin: [number, number] = [2, 48];
const first: [number, number] = [2, 48.004];
const second: [number, number] = [2.004, 48];

function route(
  type: "loop" | "poi",
  distanceKm: number,
  destination = first,
): GeneratedQuest {
  const coordinates =
    type === "loop" ? [origin, first, origin] : [origin, destination];
  return {
    id: `quest-${distanceKm}`,
    title: "Quête de test",
    description: "",
    type,
    difficulty: "easy",
    xpReward: 0,
    origin,
    destination: coordinates.at(-1)!,
    waypoints: coordinates,
    route: {
      coordinates,
      distanceKm,
      durationMinutes: 20,
      elevationGain: 0,
      elevationLoss: 0,
      source: "mapbox",
    },
    createdAt: 0,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("parcours des quêtes du jour", () => {
  it("retient une boucle dans la marge et arrête de chercher", async () => {
    const generate = vi
      .spyOn(generator, "generateRandomQuest")
      .mockResolvedValueOnce(route("loop", 2.4))
      .mockResolvedValueOnce(route("loop", 1.6));
    expect(
      (await findDailyQuestRoute("loop", origin, 1.5))?.route.distanceKm,
    ).toBe(1.6);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("retient le circuit praticable le plus proche si aucun ne tient dans la marge", async () => {
    vi.spyOn(generator, "generateRandomQuest")
      .mockResolvedValueOnce(route("loop", 2.4))
      .mockResolvedValueOnce(route("loop", 1.8))
      .mockResolvedValueOnce(route("loop", 2.1));
    expect(
      (await findDailyQuestRoute("loop", origin, 1.5))?.route.distanceKm,
    ).toBe(1.8);
  });

  it("écarte un lieu trop loin par la route et essaie une autre destination", async () => {
    vi.spyOn(directions, "fetchMultiPointRoute").mockRejectedValue(
      new Error("Retour indisponible"),
    );
    const search = vi
      .spyOn(generator, "findNearbyPoiTarget")
      .mockResolvedValueOnce({ coordinates: first, name: "Premier parc" })
      .mockResolvedValueOnce({ coordinates: second, name: "Second parc" });
    vi.spyOn(generator, "generateRandomQuest")
      .mockResolvedValueOnce(route("poi", 2.8))
      .mockResolvedValueOnce(route("poi", 1.2, second));
    expect(
      (await findDailyQuestRoute("poi", origin, 1.5))?.destination,
    ).toEqual(second);
    expect(search).toHaveBeenNthCalledWith(
      2,
      origin,
      undefined,
      1.5,
      undefined,
      expect.arrayContaining([first]),
    );
  });

  it("joint un itinéraire retour sans changer la destination de réussite", async () => {
    vi.spyOn(generator, "findNearbyPoiTarget").mockResolvedValue({
      coordinates: first,
      name: "Parc",
    });
    const outbound = route("poi", 1.5);
    const inbound = {
      ...outbound.route,
      coordinates: [first, origin],
      distanceKm: 1.7,
    };
    vi.spyOn(generator, "generateRandomQuest").mockResolvedValue(outbound);
    vi.spyOn(directions, "fetchMultiPointRoute").mockResolvedValue(inbound);
    expect(await findDailyQuestRoute("poi", origin, 1.5)).toMatchObject({
      destination: first,
      route: outbound.route,
      returnRoute: inbound,
    });
  });
});
