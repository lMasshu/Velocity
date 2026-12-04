import { describe, expect, it } from "vitest";
import {
  projectMapPortions,
  projectPortions,
  TRACE_FRAMES,
  type TracePoint,
} from "./traceProjection";

/** Ligne droite vers l'est, `count` points à partir de `start`. */
function eastward(count: number, start: TracePoint = [2.3, 49.9]) {
  return Array.from({ length: count }, (_, index): TracePoint => [
    start[0] + index * 0.0001,
    start[1],
  ]);
}

const visibleLoop: TracePoint[] = [
  [2.3, 49.9],
  [2.31, 49.91],
  [2.32, 49.9],
];

/** Départ masqué, loin au sud-ouest de la partie visible. */
const hiddenStart: TracePoint[] = [
  [2.2, 49.8],
  [2.25, 49.85],
  [2.3, 49.9],
];

/** Vérifie que chaque point dessiné tient dans le cadre `width` x `height`. */
function expectInsideFrame(
  points: readonly (readonly [number, number])[],
  { width, height }: { width: number; height: number },
) {
  for (const [x, y] of points) {
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThanOrEqual(width);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(height);
  }
}

describe("projectPortions", () => {
  it("cadre la vue sur tout le tracé : la partie masquée et ses extrémités restent visibles", () => {
    const projection = projectPortions(
      [{ points: hiddenStart, hidden: true }, { points: visibleLoop }],
      TRACE_FRAMES.hero,
    )!;
    const [hidden, visible] = projection.portions;

    expect(hidden.hidden).toBe(true);
    expect(visible.hidden).toBe(false);
    expectInsideFrame([...hidden.points, ...visible.points], TRACE_FRAMES.hero);
  });

  it("place le tracé dans le cadre, le nord en haut", () => {
    // Trajet vers le nord-est.
    const projection = projectPortions(
      [
        {
          points: [
            [2.3, 48.85],
            [2.31, 48.86],
          ],
        },
      ],
      TRACE_FRAMES.card,
    )!;
    const [start, end] = projection.portions[0].points;

    expectInsideFrame([start, end], TRACE_FRAMES.card);
    expect(end[0]).toBeGreaterThan(start[0]); // vers l'est : vers la droite
    expect(end[1]).toBeLessThan(start[1]); // vers le nord : vers le haut
  });

  it("ne déforme pas : un carré GPS reste à peu près carré à l'écran", () => {
    const latitude = 49.9;
    const deltaLatitude = 0.01;
    const deltaLongitude = deltaLatitude / Math.cos((latitude * Math.PI) / 180);
    const [a, b, c] = projectPortions(
      [
        {
          points: [
            [2.3, latitude],
            [2.3 + deltaLongitude, latitude],
            [2.3 + deltaLongitude, latitude + deltaLatitude],
          ],
        },
      ],
      TRACE_FRAMES.card,
    )!.portions[0].points;

    const width = Math.abs(b[0] - a[0]);
    const height = Math.abs(c[1] - b[1]);
    expect(width / height).toBeCloseTo(1, 1);
  });

  it("cadre sur la partie masquée quand rien n'est visible", () => {
    const projection = projectPortions(
      [{ points: hiddenStart, hidden: true }],
      TRACE_FRAMES.card,
    )!;

    expectInsideFrame(projection.portions[0].points, TRACE_FRAMES.card);
  });

  it("projette le curseur avec la même caméra que le tracé", () => {
    const projection = projectPortions(
      [{ points: visibleLoop }],
      TRACE_FRAMES.card,
    )!;

    expect(projection.project(visibleLoop[1])).toEqual(
      projection.portions[0].points[1],
    );
    expect(projection.project([Number.NaN, 49.9])).toBeNull();
  });

  it("répartit les 200 points d'une vignette au prorata des portions, extrémités comprises", () => {
    const first = eastward(3000);
    const second = eastward(1000, [2.6, 49.9]);
    const projection = projectPortions(
      [{ points: first }, { points: second }],
      TRACE_FRAMES.card,
    )!;
    const [a, b] = projection.portions.map((portion) => portion.points);

    expect(a).toHaveLength(150);
    expect(b).toHaveLength(50);
    expect(a[0]).toEqual(projection.project(first[0]));
    expect(a.at(-1)).toEqual(projection.project(first.at(-1)!));
    expect(b[0]).toEqual(projection.project(second[0]));
    expect(b.at(-1)).toEqual(projection.project(second.at(-1)!));
  });

  it("dessine jusqu'à 400 points dans la grande variante", () => {
    const projection = projectPortions(
      [{ points: eastward(3000) }, { points: eastward(1000, [2.6, 49.9]) }],
      TRACE_FRAMES.hero,
    )!;

    expect(projection.portions.map(({ points }) => points.length)).toEqual([
      300, 100,
    ]);
  });

  it("garde dessinable une portion minuscule face à une longue", () => {
    const projection = projectPortions(
      [{ points: eastward(3000) }, { points: eastward(2, [2.6, 49.9]) }],
      TRACE_FRAMES.card,
    )!;

    expect(projection.portions[1].points).toHaveLength(2);
  });

  it("écarte les portions de moins de deux points et dessine les autres", () => {
    const projection = projectPortions(
      [{ points: [[2.1, 49.9]] }, { points: visibleLoop }],
      TRACE_FRAMES.card,
    )!;

    expect(projection.portions).toHaveLength(1);
    expect(projection.portions[0].points).toHaveLength(3);
  });

  it("ne dessine rien sans portion d'au moins deux points distincts", () => {
    expect(projectPortions([], TRACE_FRAMES.card)).toBeNull();
    expect(
      projectPortions(
        [
          {
            points: [
              [Number.NaN, 48.85],
              [2.3, 120],
            ],
          },
        ],
        TRACE_FRAMES.card,
      ),
    ).toBeNull();
    expect(
      projectPortions(
        [{ points: [[2.3, 49.9]] }, { points: [[2.4, 49.9]] }],
        TRACE_FRAMES.card,
      ),
    ).toBeNull();
    expect(
      projectPortions(
        [
          {
            points: [
              [2.3, 49.9],
              [2.3, 49.9],
            ],
          },
        ],
        TRACE_FRAMES.card,
      ),
    ).toBeNull();
  });
});

describe("projectMapPortions", () => {
  it("cadre la caméra sur tout le tracé, partie masquée comprise", () => {
    const withHidden = projectMapPortions(
      [{ points: hiddenStart, hidden: true }, { points: visibleLoop }],
      TRACE_FRAMES.hero,
    )!;
    const wholeTrace = projectMapPortions(
      [{ points: [...hiddenStart, ...visibleLoop] }],
      TRACE_FRAMES.hero,
    )!;

    expect(withHidden.camera).toBe(wholeTrace.camera);
    expect(withHidden.portions[0].hidden).toBe(true);
    expectInsideFrame(
      withHidden.portions.flatMap(({ points }) => points),
      TRACE_FRAMES.hero,
    );
  });

  it("ignore les coordonnées non numériques", () => {
    const invalid: TracePoint = [Number.NaN, 48.85];

    expect(
      projectMapPortions(
        [{ points: [invalid, [2.3, 48.85]] }],
        TRACE_FRAMES.card,
      ),
    ).toBeNull();
  });

  it("projette le curseur avec la même caméra que les portions", () => {
    const projection = projectMapPortions(
      [{ points: visibleLoop }],
      TRACE_FRAMES.card,
    )!;

    expect(projection.project(visibleLoop[2])).toEqual(
      projection.portions[0].points[2],
    );
    expect(projection.project([2.3, 89])).toBeNull();
  });

  it("garde le tracé dans le cadre de la grande variante", () => {
    const projection = projectMapPortions(
      [{ points: visibleLoop }],
      TRACE_FRAMES.hero,
    )!;

    expectInsideFrame(projection.portions[0].points, TRACE_FRAMES.hero);
  });

  it("ne cadre rien sans portion dessinable", () => {
    expect(
      projectMapPortions([{ points: [[2.3, 49.9]] }], TRACE_FRAMES.card),
    ).toBeNull();
  });
});
