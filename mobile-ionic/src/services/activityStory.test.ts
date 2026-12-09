import { describe, expect, it } from "vitest";
import type { OutingFacts } from "./activityDetailModel";
import { MAX_STORY_LINES, storyCandidates, storyLines } from "./activityStory";

const facts = (overrides: Partial<OutingFacts> = {}): OutingFacts => ({
  activityType: "run",
  startedAt: "2026-11-18T11:06:39.000Z",
  endedAt: "2026-11-18T11:15:31.000Z",
  distanceMeters: 1279,
  activeSeconds: 408,
  elapsedSeconds: 532,
  elevationGainMeters: 24,
  source: "Téléphone",
  fromWatch: false,
  showsPause: true,
  xpEarned: 14,
  ...overrides,
});

const texts = (lines: { value: string; text: string }[]) =>
  lines.map((line) => `${line.value} ${line.text}`);

describe("storyCandidates", () => {
  it("propose plusieurs images par mesure, à la bonne échelle", () => {
    const candidates = storyCandidates(facts({ distanceMeters: 213 }));

    expect(texts(candidates.distance)).toEqual([
      "328 baguettes mises bout à bout.",
      "18 longueurs de bus mises bout à bout.",
      "9 longueurs de court de tennis.",
      "4,3 longueurs de bassin olympique, sans se mouiller.",
      "2 terrains de football parcourus.",
    ]);
    expect(texts(candidates.climb)).toEqual([
      "141 marches d'escalier gravies.",
      "8 étages gravis, sans ascenseur.",
      "4,8 girafes empilées à escalader.",
    ]);
    expect(texts(candidates.duration)).toEqual([
      "2,3 œufs à la coque cuits pendant l'effort.",
      "1,9 chanson écoutée.",
    ]);
    expect(texts(candidates.moving)).toEqual([
      "76\u00a0% du temps passé en mouvement.",
      "24\u00a0% du temps à reprendre son souffle, pas plus.",
    ]);
  });

  it("passe aux grandes images pour une grosse sortie", () => {
    const candidates = storyCandidates(
      facts({
        distanceMeters: 84_390,
        elevationGainMeters: 660,
        activeSeconds: 4 * 3600,
      }),
    );

    expect(texts(candidates.distance)).toContain(
      "2 marathons mis bout à bout.",
    );
    expect(texts(candidates.distance)).not.toContainEqual(
      expect.stringContaining("baguette"),
    );
    expect(texts(candidates.climb)).toContain(
      "2 fois la hauteur de la tour Eiffel en montée.",
    );
    expect(texts(candidates.duration)).toContain("2 films d'affilée.");
  });

  it("compare la vitesse moyenne seulement quand elle dépasse nettement la marche", () => {
    const walk = storyCandidates(
      facts({ distanceMeters: 5000, activeSeconds: 3600 }),
    );
    expect(texts(walk.speed)).toEqual([
      "1\u202f389 fois plus vite qu'un escargot.",
      "17 fois plus vite qu'une tortue.",
    ]);

    const run = storyCandidates(
      facts({ distanceMeters: 10_000, activeSeconds: 3600 }),
    );
    expect(texts(run.speed)).toContain("2 fois plus vite qu'un marcheur.");
  });

  it("accorde au singulier sous 2", () => {
    expect(
      texts(storyCandidates(facts({ distanceMeters: 105 })).distance),
    ).toContain("1 terrain de football parcouru.");
    expect(
      texts(storyCandidates(facts({ elevationGainMeters: 3 })).climb),
    ).toContain("1 étage gravi, sans ascenseur.");
  });

  it("tait ce qui n'a pas de sens", () => {
    const candidates = storyCandidates(
      facts({
        distanceMeters: 0,
        elevationGainMeters: 0,
        showsPause: false,
      }),
    );
    expect(candidates.distance).toEqual([]);
    expect(candidates.climb).toEqual([]);
    expect(candidates.speed).toEqual([]);
    expect(candidates.moving).toEqual([]);
    expect(
      storyCandidates(facts({ activeSeconds: 532, elapsedSeconds: 532 }))
        .moving,
    ).toEqual([]);
  });
});

describe("storyLines", () => {
  it("choisit une image par mesure, toujours la même pour une sortie", () => {
    const lines = storyLines(facts());

    expect(lines.length).toBeLessThanOrEqual(MAX_STORY_LINES);
    expect(lines[0].id).toBe("distance");
    expect(new Set(lines.map((line) => line.id)).size).toBe(lines.length);
    expect(storyLines(facts())).toEqual(lines);
  });

  it("varie d'une sortie à l'autre", () => {
    const told = new Set(
      Array.from({ length: 30 }, (_, minute) =>
        texts(
          storyLines(
            facts({
              startedAt: `2026-11-18T11:${String(minute).padStart(2, "0")}:00.000Z`,
            }),
          ),
        ).join(" | "),
      ),
    );
    expect(told.size).toBeGreaterThan(10);
  });
});
