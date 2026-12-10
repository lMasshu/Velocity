import { describe, expect, it } from "vitest";
import type { ActivityDetailData } from "../../services/activityDetail";
import { analyzeSeries, type ActivityAnalysis } from "./activityAnalysis";
import {
  roundSeries,
  seriesFromCoordinates,
  seriesFromRecording,
  type ActivitySeries,
  type SeriesPoint,
} from "../../services/activitySeries";
import {
  cursorPosition,
  distanceParts,
  durationParts,
  formatArrivalMoment,
  formatStartMoment,
  friendOutingFacts,
  friendTraceDisplay,
  hasChartValues,
  hasDrawableTrace,
  measureText,
  ownerOutingFacts,
  ownerRawSeries,
  primaryMeasures,
  secondaryMeasures,
  seriesEndMeters,
  traceDisplay,
  tracePortions,
  type OutingFacts,
} from "./activityDetailModel";
import type { FriendActivityDetailDto } from "../../services/apiClient";
import { formatPaceOrSpeed } from "../../services/friendActivityFormat";
import type { TracePoint } from "../../services/traceProjection";

/** Espace insécable (U+00A0) entre un nombre et son unité. */
const NBSP = "\u00a0";

/** Séparateur des milliers de `Intl.NumberFormat("fr-FR")` : espace fine insécable. */
const NNBSP = "\u202f";

/** Point de série à `meters` mètres, sur une ligne vers l'est à la latitude 49. */
function pointAt(meters: number, longitude: number): SeriesPoint {
  return [meters / 3, meters, 30, 3, longitude, 49];
}

/** Le même point sans position, comme un ami le reçoit. */
function hide(point: SeriesPoint): SeriesPoint {
  return [point[0], point[1], point[2], point[3], null, null];
}

function positionOf(point: SeriesPoint): TracePoint {
  return [point[4] ?? NaN, point[5] ?? NaN];
}

/** Sept points espacés de 100 m. */
const line: SeriesPoint[] = Array.from({ length: 7 }, (_, index) =>
  pointAt(index * 100, 2 + index * 0.001),
);
const positions = line.map(positionOf);

/** Course enregistrée : deux segments séparés par une pause, vers l'est. */
function recordedRun() {
  const samples = Array.from({ length: 40 }, (_, index) => ({
    longitude: 2.2958 + index * 0.0004,
    latitude: 49.8941,
    timestampMs:
      1_795_000_000_000 + index * 10_000 + (index >= 20 ? 60_000 : 0),
    altitudeMeters: 30 + Math.min(index, 39 - index) * 0.8,
    speedMetersPerSecond: 3,
    source: "gps" as const,
  }));
  return {
    samples,
    segments: [
      { sampleIndices: samples.slice(0, 20).map((_, index) => index) },
      { sampleIndices: samples.slice(20).map((_, index) => index + 20) },
    ],
    activeDurationMs: 380_000,
    elapsedDurationMs: 440_000,
  };
}

const analysisWith = (
  overrides: Partial<ActivityAnalysis> = {},
): ActivityAnalysis => ({
  hasTiming: true,
  splits: [],
  elevation: null,
  maxSpeedMetersPerSecond: null,
  bestEfforts: [],
  chart: [],
  ...overrides,
});

const runFacts: OutingFacts = {
  activityType: "run",
  startedAt: "2026-11-18T11:06:39.000Z",
  endedAt: "2026-11-18T11:15:31.000Z",
  distanceMeters: 1279,
  activeSeconds: 408,
  elapsedSeconds: 532,
  elevationGainMeters: 3,
  source: "Téléphone",
  fromWatch: false,
  showsPause: true,
  xpEarned: 14,
};

const ownerActivity: ActivityDetailData = {
  id: "sortie-1",
  playerId: "joueur-1",
  activityType: "run",
  startedAt: "2026-11-18T11:06:39.000Z",
  endedAt: "2026-11-18T11:15:31.000Z",
  durationSeconds: 380,
  distanceMeters: 1279,
  elevationGainMeters: 3,
  coordinates: [],
  xpEarned: 14,
  followerTrace: null,
};

const friendActivity: FriendActivityDetailDto["activity"] = {
  id: "sortie-2",
  activityType: "run",
  startedAt: "2026-11-18T11:06:39.000Z",
  endedAt: "2026-11-18T11:15:31.000Z",
  durationSeconds: 408,
  distanceMeters: 1279,
  elevationGainMeters: 3,
  elapsedSeconds: 532,
  origin: "phone",
  deviceName: null,
  xpEarned: 14,
  series: [],
};

const labels = (measures: { label: string }[]) =>
  measures.map((measure) => measure.label);

const textOf = (
  measures: ReturnType<typeof primaryMeasures>,
  label: string,
) => {
  const measure = measures.find((candidate) => candidate.label === label);
  return measure ? measureText(measure) : undefined;
};

describe("série du propriétaire", () => {
  it("lit l'enregistrement, sinon le tracé, comme l'API", () => {
    const recording = recordedRun();
    const coordinates: [number, number][] = [
      [2, 49],
      [2.01, 49],
    ];

    expect(
      ownerRawSeries({ ...ownerActivity, recording, coordinates }),
    ).toEqual(seriesFromRecording(recording));
    expect(ownerRawSeries({ ...ownerActivity, coordinates })).toEqual(
      seriesFromCoordinates(coordinates),
    );
    expect(ownerRawSeries(ownerActivity)).toEqual([]);
  });

  it("donne au propriétaire les mêmes chiffres qu'à ses amis quand sa carte leur est cachée", () => {
    const recording = recordedRun();
    const coordinates = recording.samples.map((sample): [number, number] => [
      sample.longitude,
      sample.latitude,
    ]);
    const raw = ownerRawSeries({ ...ownerActivity, recording, coordinates });
    const sharedWithFriends = roundSeries(raw).map((portion) =>
      portion.map(hide),
    );

    expect(analyzeSeries(roundSeries(raw), "run")).toEqual(
      analyzeSeries(sharedWithFriends, "run"),
    );
  });

  it("mesure la distance du dernier point, même après une portion vide", () => {
    expect(seriesEndMeters([])).toBe(0);
    expect(seriesEndMeters([line.slice(0, 3), line.slice(3), []])).toBe(600);
  });
});

describe("carte du propriétaire", () => {
  it("ne relie jamais deux portions séparées par une pause", () => {
    expect(tracePortions([line.slice(0, 3), line.slice(3)])).toEqual([
      { points: positions.slice(0, 3) },
      { points: positions.slice(3) },
    ]);
  });

  it("ne dessine que les suites de positions connues", () => {
    const series: ActivitySeries = [
      [hide(line[0]), line[1], line[2], hide(line[3]), line[4], hide(line[5])],
      [line[5], line[6]],
    ];

    expect(tracePortions(series)).toEqual([
      { points: positions.slice(1, 3) },
      { points: positions.slice(5) },
    ]);
  });

  it("affiche tout le tracé, ou rien sans position dessinable", () => {
    expect(traceDisplay([line])).toEqual({
      kind: "map",
      portions: [{ points: positions }],
      showEndpoints: true,
    });
    expect(traceDisplay([])).toEqual({ kind: "none" });
    expect(traceDisplay([line.map(hide)])).toEqual({ kind: "none" });
    expect(traceDisplay([line.map(hide)], null)).toEqual({ kind: "none" });
  });

  it("dit ce que voient ses abonnés, d'après la réponse de l'API", () => {
    const whole = { kind: "map", portions: [{ points: positions }] };

    expect(traceDisplay([line], null)).toEqual({
      ...whole,
      showEndpoints: true,
      followerView: "owner-only",
    });
    for (const followerTrace of [[], [[positions[0]]]]) {
      expect(traceDisplay([line], followerTrace)).toEqual({
        ...whole,
        showEndpoints: true,
        sharedPortions: [],
        followerView: "hidden",
      });
    }
    expect(traceDisplay([line], [positions])).toEqual({
      ...whole,
      showEndpoints: true,
      followerView: "full",
    });
  });

  it("distingue une sortie trop courte pour être montrée d'une carte masquée", () => {
    expect(traceDisplay([line.slice(0, 2)], [])).toEqual({
      kind: "map",
      portions: [{ points: positions.slice(0, 2) }],
      showEndpoints: true,
      sharedPortions: [],
      followerView: "too-short",
    });
  });

  it("dessine en trait plein la partie que voient ses abonnés", () => {
    const shared = positions.slice(2, 5);

    expect(traceDisplay([line], [shared])).toEqual({
      kind: "map",
      portions: [{ points: positions }],
      showEndpoints: true,
      sharedPortions: [{ points: shared }],
      followerView: "partial",
    });
  });
});

describe("carte d'une sortie d'ami", () => {
  it("dessine les positions reçues, sans pastilles de départ ni d'arrivée", () => {
    expect(friendTraceDisplay([line.slice(1, 3), line.slice(4)])).toEqual({
      kind: "map",
      portions: [
        { points: positions.slice(1, 3) },
        { points: positions.slice(4) },
      ],
      showEndpoints: false,
    });
  });

  it("n'affiche rien quand la carte n'est pas partagée", () => {
    expect(friendTraceDisplay([line.map(hide)])).toBeNull();
    expect(friendTraceDisplay([])).toBeNull();
  });
});

describe("tracé dessinable", () => {
  it("demande deux points distincts", () => {
    expect(hasDrawableTrace([])).toBe(false);
    expect(hasDrawableTrace([{ points: [positions[0]] }])).toBe(false);
    expect(hasDrawableTrace([{ points: [positions[0], positions[0]] }])).toBe(
      false,
    );
    expect(hasDrawableTrace([{ points: positions.slice(0, 2) }])).toBe(true);
  });
});

describe("curseur de la carte", () => {
  it("se place sur le point de la série le plus proche", () => {
    expect(cursorPosition(line, 240)).toEqual(positions[2]);
    expect(cursorPosition(line, 10_000)).toEqual(positions[6]);
  });

  it("disparaît sans distance, sans point ou sans position", () => {
    const masked = line.map((point, index) =>
      index < 3 ? hide(point) : point,
    );

    expect(cursorPosition(line, null)).toBeNull();
    expect(cursorPosition([], 100)).toBeNull();
    expect(cursorPosition(masked, 180)).toBeNull();
    expect(cursorPosition(masked, 320)).toEqual(positions[3]);
  });
});

describe("faits de la sortie", () => {
  it("chronomètre une sortie enregistrée par le téléphone", () => {
    const facts = ownerOutingFacts({
      ...ownerActivity,
      recording: recordedRun(),
    });

    expect(facts).toMatchObject({
      activeSeconds: 380,
      elapsedSeconds: 440,
      source: "Téléphone",
      fromWatch: false,
      showsPause: true,
      xpEarned: 14,
    });
  });

  it("reconnaît la simulation et la montre, nommée ou non", () => {
    const recording = recordedRun();
    const simulated = {
      ...recording,
      samples: recording.samples.map((sample) => ({
        ...sample,
        source: "simulation" as const,
      })),
    };

    expect(
      ownerOutingFacts({ ...ownerActivity, recording: simulated }).source,
    ).toBe("Simulation GPS");
    expect(
      ownerOutingFacts({
        ...ownerActivity,
        external: { deviceName: "Apple Watch" },
      }),
    ).toMatchObject({
      source: "Apple Watch",
      fromWatch: true,
      showsPause: false,
      activeSeconds: 380,
      elapsedSeconds: 532,
    });
    expect(
      ownerOutingFacts({ ...ownerActivity, external: { deviceName: " " } })
        .source,
    ).toBe("Montre connectée");
  });

  it("n'affiche les points de progression qu'une fois la sortie acceptée par le serveur", () => {
    expect(
      ownerOutingFacts({ ...ownerActivity, pendingSync: true }).xpEarned,
    ).toBeNull();
    expect(
      ownerOutingFacts({ ...ownerActivity, syncRejection: "Refusée" }).xpEarned,
    ).toBeNull();
    expect(
      ownerOutingFacts({ ...ownerActivity, xpEarned: undefined }).xpEarned,
    ).toBeNull();
  });

  it("reprend les champs partagés avec un ami", () => {
    expect(friendOutingFacts(friendActivity)).toEqual(runFacts);
    expect(
      friendOutingFacts({
        ...friendActivity,
        origin: "watch",
        deviceName: "Forerunner 255",
        xpEarned: null,
      }),
    ).toMatchObject({
      source: "Forerunner 255",
      fromWatch: true,
      showsPause: false,
      xpEarned: null,
    });
    expect(
      friendOutingFacts({ ...friendActivity, origin: "simulation" }).source,
    ).toBe("Simulation GPS");
  });
});

describe("grands chiffres", () => {
  it("garde les formats du détail : distance, vitesse et durée", () => {
    const ride = primaryMeasures({
      ...runFacts,
      activityType: "bike",
      distanceMeters: 10_000,
      activeSeconds: 1800,
    });

    expect(labels(ride)).toEqual([
      "Distance",
      "Vitesse moyenne",
      "Temps actif",
    ]);
    expect(ride.map(measureText)).toEqual([
      "10 km",
      "20,0 km/h",
      "30 min 00 s",
    ]);
  });

  it("donne l'allure au kilomètre, ou aux 100 m en natation", () => {
    const run = primaryMeasures(runFacts);
    const swim = primaryMeasures({
      ...runFacts,
      activityType: "swim",
      distanceMeters: 750,
      activeSeconds: 900,
    });

    expect(textOf(run, "Distance")).toBe("1,28 km");
    expect(textOf(run, "Allure moyenne")).toBe(
      formatPaceOrSpeed("run", 1279, 408),
    );
    expect(textOf(swim, "Distance")).toBe("750 m");
    expect(textOf(swim, "Allure moyenne")).toBe("2'00\"/100 m");
  });

  it("sépare les unités, affichées plus petites", () => {
    expect(distanceParts(10_000)).toEqual([
      { text: "10", unit: false },
      { text: " km", unit: true },
    ]);
    expect(durationParts(3725)).toEqual([
      { text: "1", unit: false },
      { text: " h ", unit: true },
      { text: "02", unit: false },
      { text: " min ", unit: true },
      { text: "05", unit: false },
      { text: " s", unit: true },
    ]);
  });

  it("résiste aux valeurs aberrantes", () => {
    expect(measureText({ label: "", parts: distanceParts(999.6) })).toBe(
      "1 km",
    );
    expect(measureText({ label: "", parts: distanceParts(-5) })).toBe("0 m");
    expect(measureText({ label: "", parts: durationParts(-12) })).toBe(
      "0 min 00 s",
    );
    expect(measureText({ label: "", parts: durationParts(NaN) })).toBe(
      "0 min 00 s",
    );
    expect(
      textOf(
        primaryMeasures({ ...runFacts, activeSeconds: 0 }),
        "Allure moyenne",
      ),
    ).toBe("–");
  });
});

describe("mesures secondaires", () => {
  const elevation = { lossMeters: 18, minMeters: 30, maxMeters: 45.6 };

  it("détaille le relief, les temps, l'allure maximale et les points de progression", () => {
    const measures = secondaryMeasures(
      runFacts,
      analysisWith({ elevation, maxSpeedMetersPerSecond: 4 }),
    );

    expect(labels(measures)).toEqual([
      "Allure maximale",
      "Temps écoulé",
      "Temps en pause",
      "Dénivelé positif",
      "Dénivelé négatif",
      "Altitude minimale",
      "Altitude maximale",
      "Points de progression",
    ]);
    expect(measures.map(measureText)).toEqual([
      "4'10\"/km",
      "8 min 52 s",
      "2 min 04 s",
      "3 m",
      "18 m",
      "30 m",
      "46 m",
      `+14${NBSP}pts`,
    ]);
    // « pts » est une unité, affichée en plus petit comme « km » : le libellé la dit en entier.
    expect(measures.at(-1)?.parts).toEqual([
      { text: "+14", unit: false },
      { text: `${NBSP}pts`, unit: true },
    ]);
    expect(measures.at(-1)?.reward).toBe(true);
    expect(measures.map(measureText).join(" ")).not.toMatch(/\bXP\b/);
  });

  it("accorde les points de progression au singulier, sans signe pour zéro", () => {
    const points = (xpEarned: number) =>
      textOf(
        secondaryMeasures({ ...runFacts, xpEarned }, analysisWith()),
        "Points de progression",
      );

    expect(points(1)).toBe(`+1${NBSP}pt`);
    expect(points(0)).toBe(`0${NBSP}pt`);
    expect(points(1234)).toBe(`+1${NNBSP}234${NBSP}pts`);
  });

  it("donne la vitesse maximale en vélo", () => {
    const measures = secondaryMeasures(
      { ...runFacts, activityType: "bike" },
      analysisWith({ maxSpeedMetersPerSecond: 10 }),
    );

    expect(textOf(measures, "Vitesse maximale")).toBe("36,0 km/h");
    expect(textOf(measures, "Allure maximale")).toBeUndefined();
  });

  it("n'affiche pas de relief dans l'eau", () => {
    const measures = secondaryMeasures(
      { ...runFacts, activityType: "swim" },
      analysisWith({ elevation }),
    );

    expect(labels(measures)).not.toContain("Dénivelé positif");
    expect(labels(measures)).not.toContain("Dénivelé négatif");
    expect(labels(measures)).not.toContain("Altitude maximale");
  });

  it("tait un dénivelé nul, mesuré ou non", () => {
    const watch = {
      ...runFacts,
      fromWatch: true,
      showsPause: false,
      elevationGainMeters: 0,
    };

    expect(labels(secondaryMeasures(watch, analysisWith()))).not.toContain(
      "Dénivelé positif",
    );
    expect(
      textOf(
        secondaryMeasures(
          { ...watch, elevationGainMeters: 40 },
          analysisWith(),
        ),
        "Dénivelé positif",
      ),
    ).toBe("40 m");
    expect(
      labels(secondaryMeasures(watch, analysisWith({ elevation }))),
    ).not.toContain("Dénivelé positif");
    expect(labels(secondaryMeasures(watch, analysisWith()))).not.toContain(
      "Temps en pause",
    );
  });

  it("n'affiche pas de doublon : temps écoulé sans pause, altitude d'une sortie plate", () => {
    const flat = { lossMeters: 0, minMeters: 180, maxMeters: 180.2 };
    const measures = secondaryMeasures(
      { ...runFacts, elapsedSeconds: runFacts.activeSeconds },
      analysisWith({ elevation: flat }),
    );

    expect(labels(measures)).not.toContain("Temps écoulé");
    expect(labels(measures)).not.toContain("Temps en pause");
    expect(labels(measures)).not.toContain("Dénivelé négatif");
    expect(textOf(measures, "Altitude")).toBe("180 m");
    expect(labels(measures)).not.toContain("Altitude minimale");
  });

  it("ne descend jamais sous zéro pour la pause et garde les altitudes négatives", () => {
    const measures = secondaryMeasures(
      { ...runFacts, elapsedSeconds: 400, xpEarned: null },
      analysisWith({
        elevation: { lossMeters: 0, minMeters: -12.4, maxMeters: -0.4 },
      }),
    );

    expect(textOf(measures, "Temps en pause")).toBe("0 min 00 s");
    expect(textOf(measures, "Altitude minimale")).toBe("-12 m");
    expect(textOf(measures, "Altitude maximale")).toBe("0 m");
    // Sans points crédités, ni la tuile ni l'ancien libellé « Expérience ».
    expect(labels(measures)).not.toContain("Points de progression");
    expect(labels(measures)).not.toContain("Expérience");
  });
});

describe("dates de la sortie", () => {
  const local = (day: number, hours: number, minutes: number) =>
    new Date(2026, 10, day, hours, minutes).toISOString();

  it("donne le départ en toutes lettres", () => {
    expect(formatStartMoment(local(18, 12, 6))).toBe(
      "Mercredi 18 novembre 2026 à 12:06",
    );
    expect(formatStartMoment("pas une date")).toBe("Date inconnue");
  });

  it("donne l'heure d'arrivée, et sa date si elle change", () => {
    expect(formatArrivalMoment(local(18, 12, 6), local(18, 12, 15))).toBe(
      "à 12:15",
    );
    expect(formatArrivalMoment(local(18, 23, 30), local(19, 0, 15))).toBe(
      "le jeudi 19 novembre 2026 à 00:15",
    );
  });
});

describe("graphiques", () => {
  it("ne demande une section que s'il y a une valeur à tracer", () => {
    const point = {
      meters: 500,
      altitudeMeters: null,
      speedMetersPerSecond: null,
      portion: 0,
    };

    expect(hasChartValues([], "run")).toBe(false);
    expect(hasChartValues([point], "run")).toBe(false);
    expect(hasChartValues([{ ...point, altitudeMeters: 30 }], "run")).toBe(
      true,
    );
    expect(
      hasChartValues([{ ...point, speedMetersPerSecond: 3 }], "bike"),
    ).toBe(true);
  });
});
