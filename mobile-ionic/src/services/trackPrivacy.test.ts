import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_TRACK_MASK_METERS,
  LIBRARY_MIN_MASK_METERS,
  MIN_FOLLOWER_TRACE_METERS,
  TRACK_MASK_METERS,
  publicationMaskMeters,
  toTracePieces,
  trackPrivacyOf,
} from "./trackPrivacy";

/**
 * Entité de l'API, lue au lancement du test et non importée : le build Docker du front ne
 * copie que `mobile-ionic/`, et son `tsc` ne doit pas dépendre d'un fichier de l'API.
 */
const API_PLAYER_PATH = path.resolve(
  __dirname,
  "../../../apps/api/src/core/entities/player.ts",
);

/** Service de masquage de l'API, lu de la même façon. */
const API_TRACK_PRIVACY_PATH = path.resolve(
  __dirname,
  "../../../apps/api/src/core/services/trackPrivacy.ts",
);

/** Valeurs d'une constante `export const NOM = [...] as const;` du fichier de l'API. */
function apiConstant(source: string, name: string): unknown[] {
  const match = new RegExp(
    `export const ${name} = \\[([^\\]]*)\\] as const;`,
  ).exec(source);
  if (!match) throw new Error(`${name} introuvable dans l'entité de l'API`);
  return JSON.parse(`[${match[1].replace(/'/g, '"')}]`);
}

describe("réglage de la carte des sorties", () => {
  it("propose les mêmes valeurs que l'API, 200 m par défaut", () => {
    const source = fs.readFileSync(API_PLAYER_PATH, "utf8");

    expect(apiConstant(source, "TRACK_MASK_METERS")).toEqual([
      ...TRACK_MASK_METERS,
    ]);
    expect(apiConstant(source, "TRACK_VISIBILITIES")).toEqual([
      "owner",
      "followers",
    ]);
    expect(source).toContain(
      `DEFAULT_TRACK_MASK_METERS: TrackMaskMeters = ${DEFAULT_TRACK_MASK_METERS};`,
    );
  });

  it("partage avec l'API la longueur visible minimale d'une carte d'abonné", () => {
    const source = fs.readFileSync(API_TRACK_PRIVACY_PATH, "utf8");

    expect(source).toContain(
      `export const MIN_VISIBLE_METERS = ${MIN_FOLLOWER_TRACE_METERS};`,
    );
  });

  it("publie un parcours masqué avec la distance de la carte, 200 m au moins, comme l'API (#213)", () => {
    const source = fs.readFileSync(API_TRACK_PRIVACY_PATH, "utf8");

    expect(source).toContain(
      `export const LIBRARY_MIN_MASK_METERS = ${LIBRARY_MIN_MASK_METERS};`,
    );
    expect(TRACK_MASK_METERS.map(publicationMaskMeters)).toEqual([
      200, 200, 200, 200, 500, 1000,
    ]);
  });

  it("lit le réglage du profil, carte cachée et 200 m par défaut", () => {
    expect(trackPrivacyOf(null)).toEqual({
      visibility: "owner",
      maskMeters: 200,
    });
    expect(
      trackPrivacyOf({ trackVisibility: "followers", trackMaskMeters: 500 }),
    ).toEqual({ visibility: "followers", maskMeters: 500 });
    expect(trackPrivacyOf({ trackMaskMeters: 300 })).toEqual({
      visibility: "owner",
      maskMeters: 200,
    });
  });
});

describe("toTracePieces", () => {
  it("garde les morceaux d'au moins deux positions valides", () => {
    expect(
      toTracePieces([
        [
          [2.3, 49.9],
          [2.31, 49.91],
        ],
        [[2.4, 49.95]],
        [],
      ]),
    ).toEqual([
      [
        [2.3, 49.9],
        [2.31, 49.91],
      ],
    ]);
    expect(toTracePieces([])).toEqual([]);
  });

  it("refuse tout ce qui n'est pas une liste de listes de positions", () => {
    for (const value of [
      null,
      undefined,
      "trace",
      [[2.3, 49.9]],
      [[[2.3, 49.9], "point"]],
      [
        [
          [181, 49.9],
          [2.3, 49.9],
        ],
      ],
      [
        [
          [2.3, 91],
          [2.3, 49.9],
        ],
      ],
      [
        [
          [2.3, Number.NaN],
          [2.3, 49.9],
        ],
      ],
      [
        [
          ["2.3", "49.9"],
          [2.3, 49.9],
        ],
      ],
    ]) {
      expect(toTracePieces(value)).toBeNull();
    }
  });
});
