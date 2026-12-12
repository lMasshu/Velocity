import { describe, expect, it } from "vitest";
import { analyzeSeries } from "./activityAnalysis";
import type {
  ActivitySeries,
  SeriesPoint,
} from "../../services/activitySeries";

/** Point construit à la main : temps, distance et altitude, sans vitesse ni position. */
const point = (
  seconds: number | null,
  meters: number,
  altitude: number | null = null,
): SeriesPoint => [seconds, meters, altitude, null, null, null];

/** Portion d'un point par mètre, de `fromMeters` à `toMeters`, à vitesse constante. */
function steadyPortion(
  fromMeters: number,
  toMeters: number,
  fromSeconds: number,
  metersPerSecond: number,
  altitude: number,
): SeriesPoint[] {
  const points: SeriesPoint[] = [];
  for (let meters = fromMeters; meters <= toMeters; meters += 1) {
    const seconds = fromSeconds + (meters - fromMeters) / metersPerSecond;
    points.push(point(seconds, meters, altitude));
  }
  return points;
}

describe("passages par kilomètre", () => {
  it("découpe les kilomètres ronds et repère le plus rapide", () => {
    const portion = Array.from({ length: 21 }, (_, index) =>
      point(index <= 10 ? 30 * index : 300 + 28 * (index - 10), 100 * index),
    );

    expect(analyzeSeries([portion], "run").splits).toEqual([
      {
        index: 1,
        meters: 1000,
        seconds: expect.closeTo(300, 6),
        altitudeDeltaMeters: null,
        isFastest: false,
      },
      {
        index: 2,
        meters: 1000,
        seconds: expect.closeTo(280, 6),
        altitudeDeltaMeters: null,
        isFastest: true,
      },
    ]);
  });

  it("garde le reste final à partir de 0,5 m", () => {
    const withRest = analyzeSeries(
      [[point(0, 0), point(300, 1000), point(360, 1200)]],
      "run",
    ).splits;
    expect(withRest).toHaveLength(2);
    expect(withRest[1]).toEqual({
      index: 2,
      meters: expect.closeTo(200, 6),
      seconds: expect.closeTo(60, 6),
      altitudeDeltaMeters: null,
      isFastest: false,
    });

    const tooShort = analyzeSeries([[point(0, 0), point(400, 1000.4)]], "run");
    expect(tooShort.splits).toHaveLength(1);

    const justEnough = analyzeSeries(
      [[point(0, 0), point(400, 1000.5)]],
      "run",
    );
    expect(justEnough.splits.map((split) => split.meters)).toEqual([
      1000,
      expect.closeTo(0.5, 9),
    ]);
  });

  it("interpole le temps et l’altitude à la frontière du kilomètre", () => {
    const { splits } = analyzeSeries(
      [[point(0, 0, 100), point(400, 1200, 112), point(500, 1500, 109)]],
      "run",
    );

    expect(splits).toEqual([
      {
        index: 1,
        meters: 1000,
        seconds: expect.closeTo(1000 / 3, 6),
        altitudeDeltaMeters: expect.closeTo(10, 6),
        isFastest: false,
      },
      {
        index: 2,
        meters: expect.closeTo(500, 6),
        seconds: expect.closeTo(500 / 3, 6),
        altitudeDeltaMeters: expect.closeTo(-1, 6),
        isFastest: false,
      },
    ]);
  });

  it("enchaîne les portions sans compter la pause qui les sépare", () => {
    const series: ActivitySeries = [
      [point(0, 0, 50), point(180, 600, 52)],
      [point(180, 600, 49), point(300, 1000, 51), point(420, 1400, 54)],
    ];

    const { splits, elevation } = analyzeSeries(series, "run");

    expect(splits).toEqual([
      {
        index: 1,
        meters: 1000,
        seconds: expect.closeTo(300, 6),
        altitudeDeltaMeters: expect.closeTo(1, 6),
        isFastest: false,
      },
      {
        index: 2,
        meters: expect.closeTo(400, 6),
        seconds: expect.closeTo(120, 6),
        altitudeDeltaMeters: expect.closeTo(3, 6),
        isFastest: false,
      },
    ]);
    // La baisse de 52 à 49 m entre les deux portions n'entre pas dans le D−.
    expect(elevation).toEqual({ lossMeters: 0, minMeters: 49, maxMeters: 54 });
  });

  it("ne marque que le kilomètre complet le plus rapide, jamais le reste", () => {
    const { splits } = analyzeSeries(
      [
        [
          point(0, 0),
          point(300, 1000),
          point(580, 2000),
          point(870, 3000),
          point(900, 3200),
        ],
      ],
      "run",
    );

    expect(splits.map((split) => split.isFastest)).toEqual([
      false,
      true,
      false,
      false,
    ]);

    const tie = analyzeSeries(
      [[point(0, 0), point(300, 1000), point(600, 2000)]],
      "run",
    );
    expect(tie.splits.filter((split) => split.isFastest)).toHaveLength(1);

    const single = analyzeSeries(
      [[point(0, 0), point(300, 1000), point(330, 1200)]],
      "run",
    );
    expect(single.splits.some((split) => split.isFastest)).toBe(false);
  });
});

describe("altitude", () => {
  it("compte le D− comme le D+, altitude lissée et seuil de 2 m, malgré les trous", () => {
    // Descente de 100 à 90 m, une mesure sur cinq manquante, puis un palier.
    const altitudes = [
      ...Array.from({ length: 21 }, (_, index) =>
        index % 5 === 2 ? null : 100 - index * 0.5,
      ),
      ...Array.from({ length: 30 }, () => 90),
    ];
    const portion = altitudes.map((altitude, index) =>
      point(index, index * 3, altitude),
    );

    const elevation = analyzeSeries([portion], "run").elevation!;
    expect(elevation.minMeters).toBe(90);
    expect(elevation.maxMeters).toBe(100);
    expect(elevation.lossMeters).toBeGreaterThanOrEqual(8);
    expect(elevation.lossMeters).toBeLessThanOrEqual(10);
  });

  it("ne compte pas le tremblement du GPS dans le D−", () => {
    const portion = Array.from({ length: 120 }, (_, index) =>
      point(index, index * 3, 100 + [0, 1.5, -1, 2, -1.5, 0.5][index % 6]),
    );

    expect(analyzeSeries([portion], "run").elevation).toEqual({
      lossMeters: 0,
      minMeters: 98.5,
      maxMeters: 102,
    });
  });

  it("n’a pas d’altitude sans aucune mesure", () => {
    const analysis = analyzeSeries([[point(0, 0), point(10, 30)]], "run");
    expect(analysis.elevation).toBeNull();
  });
});

describe("vitesse maximale", () => {
  it("lisse un pic du GPS sur une fenêtre d’au moins 10 s", () => {
    const portion = Array.from({ length: 31 }, (_, index) =>
      point(index, index <= 14 ? 3 * index : 3 * index + 47),
    );

    const { maxSpeedMetersPerSecond } = analyzeSeries([portion], "run");

    expect(maxSpeedMetersPerSecond).toBeCloseTo(7.7, 9);
  });

  it("ne relie pas deux portions trop courtes", () => {
    const series: ActivitySeries = [
      [point(0, 0), point(6, 18)],
      [point(6, 18), point(12, 36)],
    ];

    expect(analyzeSeries(series, "run").maxSpeedMetersPerSecond).toBeNull();
  });
});

describe("meilleurs efforts", () => {
  it("interpole la fenêtre la plus rapide, d’une portion à l’autre", () => {
    const steps = [
      point(0, 0),
      point(100, 300),
      point(160, 600),
      point(260, 900),
    ];
    const expected = [
      { meters: 400, label: "400 m", seconds: expect.closeTo(280 / 3, 6) },
    ];

    expect(analyzeSeries([steps], "run").bestEfforts).toEqual(expected);
    expect(
      analyzeSeries(
        [steps.slice(0, 2), steps.slice(1, 3), steps.slice(2)],
        "trail",
      ).bestEfforts,
    ).toEqual(expected);
  });

  it("ne garde que les distances couvertes par la sortie", () => {
    const portion = Array.from({ length: 51 }, (_, index) =>
      point(30 * index, 100 * index),
    );

    expect(analyzeSeries([portion], "run").bestEfforts).toEqual([
      { meters: 400, label: "400 m", seconds: expect.closeTo(120, 6) },
      { meters: 1000, label: "1 km", seconds: expect.closeTo(300, 6) },
      { meters: 5000, label: "5 km", seconds: expect.closeTo(1500, 6) },
    ]);
  });

  it("est réservé à la course et au trail", () => {
    const portion = [point(0, 0), point(100, 500), point(200, 1000)];
    expect(analyzeSeries([portion], "bike").bestEfforts).toEqual([]);
    expect(analyzeSeries([portion], "walk").bestEfforts).toEqual([]);
  });
});

describe("graphiques", () => {
  it("ne mélange jamais deux portions dans un même point", () => {
    const series: ActivitySeries = [
      steadyPortion(0, 600, 0, 4, 50),
      steadyPortion(600, 1600, 150, 2, 60),
    ];

    const { chart } = analyzeSeries(series, "run");

    const portions = chart.map((entry) => entry.portion);
    expect(chart.length).toBeLessThanOrEqual(300);
    expect(portions).toEqual([...portions].sort((a, b) => a - b));
    expect(new Set(chart.map((entry) => entry.portion))).toEqual(
      new Set([0, 1]),
    );
    for (const entry of chart) {
      expect(entry.altitudeMeters).toBe(entry.portion === 0 ? 50 : 60);
      expect(entry.speedMetersPerSecond).toBe(entry.portion === 0 ? 4 : 2);
    }
  });

  it("n’affiche pas d’allure à l’arrêt", () => {
    const moving = Array.from({ length: 101 }, (_, index) =>
      point(index, 3 * index),
    );
    const restart = Array.from({ length: 100 }, (_, index) =>
      point(161 + index, 300.3 + 3 * (index + 1)),
    );
    const series: ActivitySeries = [[...moving, point(160, 300.3), ...restart]];

    const { chart } = analyzeSeries(series, "run");
    const stopped = chart.filter(
      (entry) => entry.speedMetersPerSecond === null,
    );

    // Le premier point n'a pas encore de pas parcouru ; le second est l'arrêt.
    expect(stopped.map((entry) => entry.meters)).toEqual([
      0,
      expect.closeTo(300.15, 6),
    ]);
    for (const entry of chart) {
      if (entry.speedMetersPerSecond !== null)
        expect(entry.speedMetersPerSecond).toBeCloseTo(3, 6);
    }
  });
});

describe("sorties sans temps ou sans GPS", () => {
  it("un tracé sans horodatage n’a ni passages, ni allure, ni meilleurs efforts", () => {
    const analysis = analyzeSeries(
      [[point(null, 0), point(null, 500), point(null, 1200)]],
      "run",
    );

    expect(analysis.hasTiming).toBe(false);
    expect(analysis.splits).toEqual([]);
    expect(analysis.bestEfforts).toEqual([]);
    expect(analysis.maxSpeedMetersPerSecond).toBeNull();
    expect(analysis.chart.length).toBeGreaterThan(0);
    expect(
      analysis.chart.every((entry) => entry.speedMetersPerSecond === null),
    ).toBe(true);
  });

  it("un seul point sans temps suffit à écarter l’allure", () => {
    const analysis = analyzeSeries(
      [[point(0, 0), point(null, 500), point(200, 1200)]],
      "run",
    );

    expect(analysis.hasTiming).toBe(false);
    expect(analysis.splits).toEqual([]);
  });

  it("une série vide ne donne rien à afficher", () => {
    const empty = {
      hasTiming: false,
      splits: [],
      elevation: null,
      maxSpeedMetersPerSecond: null,
      bestEfforts: [],
      chart: [],
    };

    expect(analyzeSeries([], "run")).toEqual(empty);
    expect(analyzeSeries([[]], "run")).toEqual(empty);
  });
});

describe("performance", () => {
  it("analyse 20 000 points en moins de 50 ms", () => {
    const series: ActivitySeries = [];
    let seconds = 0;
    let meters = 0;
    for (let portionIndex = 0; portionIndex < 4; portionIndex += 1) {
      const portion: SeriesPoint[] = [];
      for (let index = 0; index < 5000; index += 1) {
        if (index > 0) {
          seconds += 1;
          meters += 2.5 + Math.sin(index / 50);
        }
        const altitude = 100 + 20 * Math.sin(meters / 500);
        portion.push([seconds, meters, altitude, 3, 2.3, 49.9]);
      }
      series.push(portion);
    }

    // Meilleur de trois essais : la compilation du premier appel ou un passage du
    // ramasse-miettes ne doivent pas rendre le test instable. Un calcul quadratique
    // prendrait plusieurs secondes sur 20 000 points.
    const durations = [1, 2, 3].map(() => {
      const startedAt = performance.now();
      analyzeSeries(series, "run");
      return performance.now() - startedAt;
    });
    const analysis = analyzeSeries(series, "run");

    expect(Math.min(...durations)).toBeLessThan(50);
    expect(analysis.chart.length).toBeLessThanOrEqual(300);
    expect(analysis.bestEfforts.map((effort) => effort.label)).toContain(
      "Marathon",
    );
  });
});
