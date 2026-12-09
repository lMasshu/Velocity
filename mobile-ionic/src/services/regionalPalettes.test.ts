import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  findRegionalPalette,
  REGIONAL_PALETTES,
  regionalPaletteVariables,
} from "./regionalPalettes";

// Surfaces de Lime Frost (design-system.css) sur lesquelles un accent peut se poser.
const LIGHT_SURFACES = ["#f4f7f0", "#e9eee4", "#e2e9da"];
const DARK_SURFACES = ["#020617", "#0f172a", "#1e293b"];

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe("palettes régionales", () => {
  it("suit les régions du catalogue de l'API, une palette par région", () => {
    // Lu avec fs comme la fixture des séries : le build du front ne copie que mobile-ionic/.
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../apps/api/src/core/services/regions.ts"),
      "utf-8",
    );
    const regions = [
      ...source.matchAll(/\{ code: '(\d+)', name: '([^']+)' \}/g),
    ].map(([, code, name]) => ({ code, name }));

    expect(regions).toHaveLength(13);
    expect(
      REGIONAL_PALETTES.map(({ id, rewardId, region }) => ({
        id,
        rewardId,
        region,
      })),
    ).toEqual(
      regions.map(({ code, name }) => ({
        id: `region-${code}`,
        rewardId: `palette-region-${code}`,
        region: name,
      })),
    );
  });

  it("garde chaque texte lisible : sur le bouton et sur toutes les surfaces de son mode", () => {
    for (const item of REGIONAL_PALETTES) {
      expect(contrast(item.fg, item.primary), item.id).toBeGreaterThanOrEqual(
        4.5,
      );
      // En sombre, l'accent sert de couleur principale, sous un texte noir (design-system.css).
      expect(
        contrast("#000000", item.accentDark),
        `${item.id} bouton sombre`,
      ).toBeGreaterThanOrEqual(4.5);
      for (const surface of LIGHT_SURFACES) {
        expect(
          contrast(item.accentLight, surface),
          `${item.id} clair ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      for (const surface of DARK_SURFACES) {
        expect(
          contrast(item.accentDark, surface),
          `${item.id} sombre ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("dérive les variables lues par design-system.css", () => {
    const brittany = findRegionalPalette("region-53");
    expect(brittany).toMatchObject({ name: "Océan breton", fg: "#ffffff" });
    expect(brittany && regionalPaletteVariables(brittany)).toEqual({
      "--sq-region-primary": "#1f6fd6",
      "--sq-region-rgb": "31, 111, 214",
      "--sq-region-tint": "#4c8cde",
      "--sq-region-shade": "#1a5eb6",
      "--sq-region-fg": "#ffffff",
      "--sq-region-fg-rgb": "255, 255, 255",
      "--sq-region-accent-light": "#1c64c1",
      "--sq-region-accent-dark": "#5693e0",
      "--sq-region-dark-rgb": "86, 147, 224",
      "--sq-region-dark-tint": "#78a9e6",
      "--sq-region-dark-shade": "#497dbe",
    });
    expect(findRegionalPalette("lime-frost")).toBeUndefined();
  });
});
