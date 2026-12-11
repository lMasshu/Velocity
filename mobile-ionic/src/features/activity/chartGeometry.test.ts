import { describe, expect, it } from "vitest";
import {
  areaPath,
  axisLength,
  buildCharts,
  chartLength,
  chartSpecs,
  describeCursor,
  distanceTicks,
  formatAxisDistance,
  formatCursorDistance,
  formatPace,
  kilometersPerHour,
  linePath,
  nearestIndexByMeters,
  paceSeconds,
  plotRuns,
  readCursor,
  valueDomain,
  xForMeters,
  yForValue,
  type ChartPoint,
} from "./chartGeometry";

function point(
  meters: number,
  altitudeMeters: number | null,
  speedMetersPerSecond: number | null,
  portion = 0,
): ChartPoint {
  return { meters, altitudeMeters, speedMetersPerSecond, portion };
}

/** Allure de 5'12"/km, exprimée en m/s. */
const PACE_5_12 = 1000 / 312;

const ALTITUDE_STEPS = [1, 2, 5, 10, 20, 25, 50, 100];

const countOf = (text: string, letter: string) => text.split(letter).length - 1;

describe("conversions et mise en forme à la française", () => {
  it("convertit la vitesse en allure par km ou par 100 m, et en km/h", () => {
    expect(paceSeconds(PACE_5_12, 1000)).toBeCloseTo(312);
    expect(paceSeconds(2, 100)).toBe(50);
    expect(paceSeconds(0, 1000)).toBeNull();
    expect(kilometersPerHour(10)).toBe(36);
  });

  it("écrit les distances en km avec une virgule décimale", () => {
    expect(formatCursorDistance(2450)).toBe("2,45 km");
    expect(formatCursorDistance(0)).toBe("0,00 km");
    expect(formatAxisDistance(0)).toBe("0 km");
    expect(formatAxisDistance(2500)).toBe("2,5 km");
    expect(formatAxisDistance(10030)).toBe("10 km");
    expect(formatAxisDistance(12345)).toBe("12,3 km");
  });
});

describe("chartSpecs", () => {
  it("affiche l'allure par km, axe inversé, pour la course et la marche", () => {
    for (const sport of ["run", "trail", "walk", "hike"]) {
      const [altitude, effort] = chartSpecs(sport);
      expect(altitude.kind).toBe("altitude");
      expect(effort.kind).toBe("pace");
      expect(effort.unit).toBe("min/km");
      expect(effort.inverted).toBe(true);
      expect(effort.formatReading(312)).toBe(`5'12"/km`);
    }
  });

  it("affiche l'allure par 100 m pour la natation", () => {
    const [, effort] = chartSpecs("swim");
    expect(effort.unit).toBe("min/100 m");
    expect(effort.formatReading(105)).toBe(`1'45"/100 m`);
    expect(effort.valueOf(point(0, null, 1))).toBe(100);
  });

  it("affiche la vitesse en km/h pour le vélo, le VTT et le ski de fond", () => {
    for (const sport of ["bike", "mtb", "cross-country-ski"]) {
      const [, effort] = chartSpecs(sport);
      expect(effort.kind).toBe("speed");
      expect(effort.inverted).toBe(false);
      expect(effort.formatReading(24.5)).toBe("24,5 km/h");
      expect(effort.valueOf(point(0, null, 10))).toBe(36);
    }
  });

  it("ignore une valeur non finie", () => {
    const [altitude, effort] = chartSpecs("run");
    expect(altitude.valueOf(point(0, Number.NaN, null))).toBeNull();
    expect(effort.valueOf(point(0, null, Number.POSITIVE_INFINITY))).toBeNull();
  });
});

describe("valueDomain", () => {
  it("arrondit les bornes à un pas rond", () => {
    expect(
      valueDomain([27.3, 64.8, 40], {
        trim: 0,
        minSpan: 20,
        steps: ALTITUDE_STEPS,
      }),
    ).toEqual({ min: 25, max: 65 });
  });

  it("n'écrase pas l'altitude d'une sortie vallonnée", () => {
    // Vélo de la recette visuelle, de 170 à 610 m : arrondies à 200 m, les bornes
    // donnaient un axe de 0 à 800 m, et la courbe n'occupait que 55 % de la hauteur.
    const [altitude] = chartSpecs("bike");

    expect(valueDomain([169.9, 402.6, 610.2], altitude.domain)).toEqual({
      min: 150,
      max: 650,
    });
  });

  it("garde chaque courbe sur plus des deux tiers de la hauteur", () => {
    const optionsBySport = ["run", "bike", "swim"].flatMap((sport) =>
      chartSpecs(sport).map((spec) => ({ ...spec.domain, trim: 0 })),
    );

    for (const options of optionsBySport) {
      for (
        let span = options.minSpan;
        span <= 50 * options.minSpan;
        span *= 1.01
      ) {
        for (const low of [0, 7.3, 168.9, 1234.5]) {
          const domain = valueDomain([low, low + span], options)!;
          const filled = span / (domain.max - domain.min);

          expect(filled, `${low} à ${low + span}`).toBeGreaterThan(2 / 3);
        }
      }
    }
  });

  it("élargit l'axe d'une sortie plate pour ne pas grossir le bruit", () => {
    const domain = valueDomain([100, 102], {
      trim: 0,
      minSpan: 20,
      steps: ALTITUDE_STEPS,
    })!;
    expect(domain.max - domain.min).toBeGreaterThanOrEqual(20);
    expect(domain.min).toBeLessThanOrEqual(100);
    expect(domain.max).toBeGreaterThanOrEqual(102);
  });

  it("écarte un pic isolé de GPS", () => {
    const speeds = [...Array.from({ length: 99 }, (_, i) => 25 + (i % 6)), 80];
    const domain = valueDomain(speeds, {
      trim: 0.02,
      minSpan: 4,
      steps: [0.5, 1, 2, 2.5, 5, 10],
    })!;
    expect(domain.min).toBeLessThanOrEqual(25);
    expect(domain.max).toBeGreaterThanOrEqual(30);
    expect(domain.max).toBeLessThan(40);
  });

  it("ne descend pas sous le plancher", () => {
    expect(
      valueDomain([0.5, 1], {
        trim: 0,
        minSpan: 4,
        steps: [0.5, 1, 2],
        floor: 0,
      }),
    ).toEqual({ min: 0, max: 3 });
  });

  it("n'a pas de domaine sans valeur", () => {
    expect(
      valueDomain([], { trim: 0, minSpan: 1, steps: ALTITUDE_STEPS }),
    ).toBeNull();
  });
});

describe("échelles", () => {
  it("place la distance de 0 à 100 % et la borne au bord", () => {
    expect(xForMeters(250, 1000)).toBe(25);
    expect(xForMeters(2000, 1000)).toBe(100);
    expect(xForMeters(-5, 1000)).toBe(0);
  });

  it("met la valeur haute en haut, sauf pour l'allure où la plus rapide est en haut", () => {
    const domain = { min: 240, max: 360 };
    expect(yForValue(360, domain, false)).toBeLessThan(
      yForValue(240, domain, false),
    );
    expect(yForValue(240, domain, true)).toBeLessThan(
      yForValue(360, domain, true),
    );
    expect(yForValue(10_000, domain, true)).toBe(yForValue(360, domain, true));
    expect(yForValue(240, domain, true)).toBeGreaterThan(0);
    expect(yForValue(360, domain, true)).toBeLessThan(100);
  });
});

describe("chemins SVG sans trou", () => {
  const scale = {
    x: (meters: number) => meters / 10,
    y: (value: number) => 100 - value,
  };

  it("relie les valeurs connues, d'une portion à l'autre", () => {
    const points = [
      point(0, 10, null),
      point(100, 20, null),
      point(200, null, null),
      point(300, 30, null),
      point(400, 40, null),
      point(500, 50, null, 1),
      point(600, 60, null, 1),
    ];
    const runs = plotRuns(
      points,
      points.map((p) => p.altitudeMeters),
      scale,
    );

    expect(runs).toEqual([
      [
        [0, 90],
        [10, 80],
        [30, 70],
        [40, 60],
        [50, 50],
        [60, 40],
      ],
    ]);
    expect(countOf(linePath(runs), "M")).toBe(1);
    expect(linePath(runs).startsWith("M0 90L10 80L30 70")).toBe(true);
  });

  it("ferme l'aire sur le bas du graphique, morceau par morceau", () => {
    const runs = plotRuns(
      [point(0, 10, null), point(100, 20, null)],
      [10, 20],
      scale,
    );
    expect(areaPath(runs)).toBe("M0 100L0 90L10 80L10 100Z");
  });

  it("ne trace rien pour un point isolé", () => {
    const points = [point(0, 10, null), point(100, null, null)];
    const runs = plotRuns(
      points,
      points.map((p) => p.altitudeMeters),
      scale,
    );
    expect(linePath(runs)).toBe("");
    expect(areaPath(runs)).toBe("");
  });
});

describe("arrêts dans les graphiques", () => {
  const withStop = [
    point(0, 30, 3),
    point(1000, 40, null),
    point(2000, 50, 3),
    point(3000, 60, 3, 1),
  ];

  it("trace la vitesse à 0 km/h pendant un arrêt, sans couper la courbe", () => {
    const [, speed] = buildCharts(withStop, "bike");

    expect(countOf(speed.linePath, "M")).toBe(1);
    expect(speed.values[1]).toBe(0);
    // 0 km/h est sous le bas de l'axe : le point est posé tout en bas.
    expect(speed.linePath).toContain(
      `L33.33 ${yForValue(0, speed.domain, false)}`,
    );
  });

  it("pose l'allure d'un arrêt en bas de l'axe, le plus lent", () => {
    const [, pace] = buildCharts(withStop, "run");

    expect(countOf(pace.linePath, "M")).toBe(1);
    expect(pace.values[1]).toBeNull();
    expect(pace.linePath).toContain(
      `L33.33 ${yForValue(pace.domain.max, pace.domain, true)}`,
    );
  });
});

describe("nearestIndexByMeters", () => {
  const meters = [0, 100, 200, 300];
  const identity = (value: number) => value;

  it("trouve le point le plus proche d'une distance", () => {
    expect(nearestIndexByMeters(meters, 149, identity)).toBe(1);
    expect(nearestIndexByMeters(meters, 151, identity)).toBe(2);
    expect(nearestIndexByMeters(meters, -10, identity)).toBe(0);
    expect(nearestIndexByMeters(meters, 1000, identity)).toBe(3);
  });

  it("renvoie -1 sans point", () => {
    expect(nearestIndexByMeters([], 10, identity)).toBe(-1);
  });
});

describe("buildCharts", () => {
  const run = [
    point(0, 30, 3),
    point(1225, 80, PACE_5_12),
    point(2450, 125, PACE_5_12),
    point(3675, 90, 2.5),
    point(4900, 60, 3.2),
  ];

  it("prépare l'altitude puis l'allure, avec l'axe des distances", () => {
    const charts = buildCharts(run, "run");

    expect(charts.map((chart) => chart.spec.kind)).toEqual([
      "altitude",
      "pace",
    ]);
    expect(chartLength(run)).toBe(4900);
    expect(charts[0].areaPath).toMatch(/Z$/);
    expect(charts[1].areaPath).toBeNull();
    expect(charts[1].linePath).toMatch(/^M/);
  });

  it("donne les bornes de chaque axe, la plus rapide en haut pour l'allure", () => {
    const [altitude, pace] = buildCharts(run, "run");

    expect(altitude.ticks.map((tick) => tick.label)).toEqual([
      String(altitude.domain.max),
      String(altitude.domain.min),
    ]);
    expect(pace.ticks[0].label).toBe(formatPace(pace.domain.min));
    expect(pace.ticks[0].position).toBeLessThan(pace.ticks[1].position);
  });

  it("omet un graphique sans aucune valeur", () => {
    const withoutSpeed = run.map((p) => ({ ...p, speedMetersPerSecond: null }));
    const withoutAltitude = run.map((p) => ({ ...p, altitudeMeters: null }));

    expect(
      buildCharts(withoutSpeed, "run").map((chart) => chart.spec.kind),
    ).toEqual(["altitude"]);
    expect(
      buildCharts(withoutAltitude, "bike").map((chart) => chart.spec.kind),
    ).toEqual(["speed"]);
    expect(buildCharts([], "run")).toEqual([]);
  });

  it("place les courbes sur l'axe de la distance totale fournie", () => {
    const [altitude, pace] = buildCharts(run, "run", 9800);

    // 4 900 m sur un axe de 9 800 m : les courbes s'arrêtent au milieu.
    expect(altitude.linePath).toMatch(/L50 [\d.]+$/);
    expect(altitude.areaPath).toMatch(/L50 100Z$/);
    expect(pace.linePath).toMatch(/L50 [\d.]+$/);
  });

  it("ne trace rien pour des points sans longueur, même avec une distance totale", () => {
    expect(buildCharts([point(0, 30, 3)], "run", 1000)).toEqual([]);
  });
});

describe("axe des distances et lecture du curseur", () => {
  it("prolonge l'axe jusqu'à la distance totale, jamais en deçà des points", () => {
    // Les points des graphiques sont au milieu de leurs seaux : la sortie va plus loin.
    const points = [point(25, 30, 3), point(5025, 40, 3)];

    expect(axisLength(points)).toBe(5025);
    expect(axisLength(points, 5050)).toBe(5050);
    expect(axisLength(points, 4000)).toBe(5025);
    expect(axisLength(points, Number.NaN)).toBe(5025);
  });

  it("gradue le début, le milieu et la fin", () => {
    expect(distanceTicks(5000)).toEqual([
      { position: 0, label: "0 km" },
      { position: 50, label: "2,5 km" },
      { position: 100, label: "5 km" },
    ]);
  });

  it("décrit la position du curseur en toutes lettres", () => {
    const points = [
      point(0, 30, 3),
      point(2450, 125, PACE_5_12),
      point(4900, 60, 3),
    ];
    const charts = buildCharts(points, "run");

    expect(describeCursor(2440, readCursor(charts, points, 2440))).toBe(
      `2,44 km, altitude 125 m, allure 5'12"/km`,
    );
  });

  it("omet une mesure absente au curseur et lit la vitesse à vélo", () => {
    const points = [
      point(0, 30, 6),
      point(6150, null, 24.5 / 3.6),
      point(12300, 40, 24.5 / 3.6),
    ];
    const charts = buildCharts(points, "bike");

    expect(describeCursor(6150, readCursor(charts, points, 6150))).toBe(
      "6,15 km, vitesse 24,5 km/h",
    );
    expect(describeCursor(12300, readCursor(charts, points, 12300))).toBe(
      "12,30 km, altitude 40 m, vitesse 24,5 km/h",
    );
  });
});
