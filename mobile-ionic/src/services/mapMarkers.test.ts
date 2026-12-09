import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAP_MARKER,
  isKnownMarkerReward,
  MAP_MARKERS,
  mapMarkerHtml,
  mapMarkerImage,
  mapMarkerOrDefault,
  markerForReward,
} from "./mapMarkers";

describe("marqueurs de carte", () => {
  it("suit les marqueurs du catalogue de l'API, plus celui par défaut", () => {
    // Lu avec fs comme les régions : le build du front ne copie que mobile-ionic/.
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../apps/api/src/core/services/rewards.ts"),
      "utf-8",
    );
    const targets = [...source.matchAll(/regionsMarker\(([\w.]+),/g)].map(
      ([, target]) => (target === "regions.length" ? "13" : target),
    );

    expect(targets).toEqual(["2", "5", "13"]);
    expect(MAP_MARKERS.map(({ rewardId }) => rewardId)).toEqual([
      null,
      ...targets.map((target) => `marker-regions-${target}`),
    ]);
  });

  it("revient au marqueur par défaut pour un choix ou une récompense inconnus", () => {
    expect(mapMarkerOrDefault("boussole").id).toBe("boussole");
    expect(mapMarkerOrDefault("licorne").id).toBe(DEFAULT_MAP_MARKER);
    expect(markerForReward("marker-regions-5").id).toBe("comete");
    expect(markerForReward(null).id).toBe(DEFAULT_MAP_MARKER);
    expect(markerForReward("marker-regions-99").id).toBe(DEFAULT_MAP_MARKER);
    expect(isKnownMarkerReward("marker-regions-13")).toBe(true);
    expect(isKnownMarkerReward("marker-regions-99")).toBe(false);
  });

  it("dessine halo, pastille et flèche avec les classes lues par Map.css", () => {
    const element = document.createElement("div");
    element.innerHTML = mapMarkerHtml(mapMarkerOrDefault("comete"));

    expect(element.querySelector(".workout-marker-pulse")).not.toBeNull();
    expect(
      element.querySelector("svg.workout-marker-dot circle"),
    ).not.toBeNull();
    expect(
      element.querySelectorAll("svg.workout-marker-arrow path"),
    ).toHaveLength(2);
  });

  it("donne une image autonome de chaque dessin pour l'aperçu", () => {
    const image = mapMarkerImage(mapMarkerOrDefault("balise"), "arrow");
    const prefix = "data:image/svg+xml,";

    expect(image.startsWith(prefix)).toBe(true);
    const svg = decodeURIComponent(image.slice(prefix.length));
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('fill="#1d4ed8"');
  });
});
