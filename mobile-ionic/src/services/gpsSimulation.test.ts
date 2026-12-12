import { describe, expect, it } from "vitest";
import type { RecordedSample } from "../data/activityRecording";
import { analyzeSeries } from "../features/activity/activityAnalysis";
import { hasChartValues } from "../features/activity/activityDetailModel";
import { roundSeries, seriesFromRecording } from "./activitySeries";
import type { SportType } from "./activityStats";
import { haversineMeters, type LngLat } from "./geo";
import {
  advanceGpsSimulation,
  createGpsSimulationCourse,
  MAX_SPEED_FACTOR,
  MIN_SPEED_FACTOR,
  simulatedAltitudeMeters,
  simulationBaseSpeed,
  type GpsSimulationCourse,
  type GpsSimulationFix,
} from "./gpsSimulation";
import {
  createRecordingState,
  maxTrackSpeedMetersPerSecond,
  reduceRecording,
} from "../features/recording/workoutRecording";

const LYON: LngLat = [4.8357, 45.764];
const START_MS = 1_000_000;

function freeRun(sport: SportType = "run", seed = 42): GpsSimulationCourse {
  return createGpsSimulationCourse({ sport, origin: LYON, seed });
}

/** Relevés successifs d'une simulation, un toutes les `stepSeconds`. */
function simulate(
  course: GpsSimulationCourse,
  seconds: number,
  stepSeconds = 1,
): GpsSimulationFix[] {
  const fixes: GpsSimulationFix[] = [];
  let distanceMeters = 0;

  for (let elapsed = stepSeconds; elapsed <= seconds; elapsed += stepSeconds) {
    const fix = advanceGpsSimulation(course, distanceMeters, stepSeconds);
    fixes.push(fix);
    distanceMeters = fix.distanceMeters;
  }

  return fixes;
}

/** Enregistre les relevés comme le fait le hook : un point « simulation » par seconde. */
function record(fixes: GpsSimulationFix[], sport: SportType) {
  let state = reduceRecording(createRecordingState(), {
    type: "start",
    timestampMs: START_MS,
  });

  fixes.forEach((fix, index) => {
    const timestampMs = START_MS + (index + 1) * 1000;
    const sample: RecordedSample = {
      latitude: fix.coords[1],
      longitude: fix.coords[0],
      timestampMs,
      altitudeMeters: fix.altitudeMeters,
      horizontalAccuracyMeters: 4,
      speedMetersPerSecond: fix.speedMetersPerSecond,
      speedSource: "native",
      source: "simulation",
    };
    state = reduceRecording(state, {
      type: "sample",
      receivedAtMs: timestampMs,
      maxTrackSpeedMetersPerSecond: maxTrackSpeedMetersPerSecond(sport),
      sample,
    });
  });

  return state;
}

describe("simulation GPS de développement", () => {
  it("suit en course libre une boucle qui revient au départ", () => {
    const course = freeRun();
    const fixes = simulate(course, 1700);
    const backHome = fixes.find(
      (fix) => fix.distanceMeters >= course.lengthMeters,
    );
    const farthest = Math.max(
      ...fixes.map((fix) => haversineMeters(fix.coords, LYON)),
    );

    expect(course.loops).toBe(true);
    expect(haversineMeters(course.path[0], LYON)).toBeLessThan(0.01);
    expect(haversineMeters(course.path.at(-1)!, LYON)).toBeLessThan(0.01);
    expect(backHome).toBeDefined();
    expect(haversineMeters(backHome!.coords, LYON)).toBeLessThan(5);
    // Une boucle, et non un aller-retour sur une même ligne : celui-ci s'éloigne de la
    // moitié du tour, la boucle de cette graine de 0,36 tour au plus.
    expect(farthest).toBeGreaterThan(500);
    expect(farthest).toBeLessThan(course.lengthMeters * 0.4);
  });

  it("redonne la même sortie pour une même graine, et une autre sinon", () => {
    const first = simulate(freeRun("run", 7), 120);

    expect(simulate(freeRun("run", 7), 120)).toEqual(first);
    expect(
      simulate(freeRun("run", 8), 120).map((fix) => fix.coords),
    ).not.toEqual(first.map((fix) => fix.coords));
  });

  it.each<SportType>([
    "walk",
    "hike",
    "run",
    "trail",
    "bike",
    "mtb",
    "cross-country-ski",
  ])("fait varier la vitesse en %s sans sortir de ses bornes", (sport) => {
    const base = simulationBaseSpeed(sport);
    const speeds = simulate(freeRun(sport, 3), 900).map(
      (fix) => fix.speedMetersPerSecond,
    );

    expect(Math.min(...speeds)).toBeGreaterThanOrEqual(
      base * MIN_SPEED_FACTOR - 1e-9,
    );
    expect(Math.max(...speeds)).toBeLessThanOrEqual(
      base * MAX_SPEED_FACTOR + 1e-9,
    );
    expect(Math.max(...speeds) - Math.min(...speeds)).toBeGreaterThan(
      base * 0.08,
    );
  });

  it("ralentit en montée et accélère en descente", () => {
    const fixes = simulate(freeRun("run", 42), 1800);
    const uphill: number[] = [];
    const downhill: number[] = [];

    // Pente lue sur les 5 s suivantes, soit une quinzaine de mètres.
    fixes.slice(0, -5).forEach((fix, index) => {
      const climb = fixes[index + 5].altitudeMeters - fix.altitudeMeters;
      if (climb >= 1) uphill.push(fix.speedMetersPerSecond);
      if (climb <= -1) downhill.push(fix.speedMetersPerSecond);
    });
    const average = (speeds: number[]): number =>
      speeds.reduce((sum, speed) => sum + speed, 0) / speeds.length;

    expect(uphill.length).toBeGreaterThan(50);
    expect(downhill.length).toBeGreaterThan(50);
    expect(average(uphill)).toBeLessThan(average(downhill) * 0.95);
  });

  it("donne à chaque lieu une altitude entière, toujours la même, avec de vraies côtes", () => {
    const place: LngLat = [4.84, 45.77];
    const altitudes = simulate(freeRun(), 1500).map(
      (fix) => fix.altitudeMeters,
    );

    expect(Number.isInteger(simulatedAltitudeMeters(place))).toBe(true);
    expect(simulatedAltitudeMeters([4.84, 45.77])).toBe(
      simulatedAltitudeMeters(place),
    );
    expect(Math.min(...altitudes)).toBeGreaterThanOrEqual(29);
    expect(Math.max(...altitudes)).toBeLessThanOrEqual(61);
    expect(
      Math.max(...altitudes) - Math.min(...altitudes),
    ).toBeGreaterThanOrEqual(10);
  });

  it("suit l'itinéraire d'une quête depuis son départ, puis s'arrête à l'arrivée", () => {
    const arrival: LngLat = [4.8357, 45.7649];
    const course = createGpsSimulationCourse({
      sport: "run",
      origin: [2.3522, 48.8566],
      route: [LYON, arrival],
      seed: 1,
    });
    const fixes = simulate(course, 60);
    const arrivedAt = fixes.findIndex((fix) => fix.finished);

    expect(course.loops).toBe(false);
    expect(haversineMeters(fixes[0].coords, LYON)).toBeLessThan(5);
    // 100 m à 3,9 m/s au plus : pas d'arrivée avant 25 s.
    expect(arrivedAt).toBeGreaterThanOrEqual(24);
    for (const fix of fixes.slice(arrivedAt)) {
      expect(haversineMeters(fix.coords, arrival)).toBeLessThan(0.01);
      expect(fix.distanceMeters).toBe(course.lengthMeters);
    }
    expect(fixes.at(-1)!.speedMetersPerSecond).toBe(0);
  });

  it("avance selon le temps réellement écoulé entre deux relevés", () => {
    const course = freeRun();
    const oneSecond = advanceGpsSimulation(course, 100, 1);
    const threeSeconds = advanceGpsSimulation(course, 100, 3);
    const noTime = advanceGpsSimulation(course, 100, 0);

    expect(threeSeconds.distanceMeters - 100).toBeCloseTo(
      (oneSecond.distanceMeters - 100) * 3,
      6,
    );
    expect(threeSeconds.speedMetersPerSecond).toBeCloseTo(
      oneSecond.speedMetersPerSecond,
      6,
    );
    expect(noTime.distanceMeters).toBe(100);
  });

  it("produit une sortie que l'enregistrement compte et que le détail analyse comme une vraie", () => {
    const fixes = simulate(freeRun("run", 42), 1800);
    const state = record(fixes, "run");
    const simulatedMeters = fixes.at(-1)!.distanceMeters;
    // À 2,25 m/s au moins, chaque point s'écarte de plus de 2 m et compte. Le D+ lissé
    // (`elevationGain.ts`) perd au plus le seuil de 2 m par côte et ne dépasse pas la
    // somme des montées d'un relevé au suivant.
    const climbedMeters = fixes
      .slice(1)
      .reduce(
        (sum, fix, index) =>
          sum + Math.max(0, fix.altitudeMeters - fixes[index].altitudeMeters),
        0,
      );

    expect(state.recording.segments).toHaveLength(1);
    expect(state.distanceMeters).toBeGreaterThan(simulatedMeters * 0.995);
    expect(state.distanceMeters).toBeLessThanOrEqual(simulatedMeters + 1);
    expect(climbedMeters).toBeGreaterThan(20);
    expect(state.elevationGainMeters).toBeGreaterThan(climbedMeters * 0.5);
    expect(state.elevationGainMeters).toBeLessThanOrEqual(climbedMeters + 5);

    const analysis = analyzeSeries(
      roundSeries(seriesFromRecording(state.recording)),
      "run",
    );
    const kilometres = analysis.splits
      .filter((split) => split.meters === 1000)
      .map((split) => split.seconds);

    expect(hasChartValues(analysis.chart, "run")).toBe(true);
    expect(kilometres.length).toBeGreaterThanOrEqual(4);
    expect(Math.max(...kilometres) - Math.min(...kilometres)).toBeGreaterThan(
      10,
    );
    expect(analysis.bestEfforts.map((effort) => effort.label)).toEqual(
      expect.arrayContaining(["400 m", "1 km"]),
    );
    expect(analysis.elevation?.lossMeters).toBeGreaterThan(0);
  });
});
