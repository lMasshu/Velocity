import type { SportType } from "./activityStats";
import { pointAlongRoute, routeLengthMeters, type LngLat } from "./geo";

/**
 * Simulation GPS de développement : le bouton à clé de l'onglet Enregistrer (`npm run dev`)
 * s'en sert pour produire une sortie crédible sans bouger. L'allure suit le sport et varie
 * (fatigue, relances, côtes), le relief monte et descend, et la course libre suit une
 * boucle qui revient au départ.
 *
 * Tout est déterministe : une même graine redonne la même sortie, et un même lieu a
 * toujours la même altitude.
 */

/** Départ quand aucune position n'est connue : le centre de Paris. */
export const DEFAULT_SIMULATION_ORIGIN: LngLat = [2.3522, 48.8566];

/**
 * Mètres par degré de latitude sur la sphère de `haversineMeters` (`geo.ts`) : la distance
 * mesurée par l'enregistrement reste celle que la simulation parcourt.
 */
const METERS_PER_DEGREE = (2 * Math.PI * 6_371_000) / 360;

/** Vitesse de base de chaque sport, en m/s : celle d'un pratiquant régulier. */
const BASE_SPEED_METERS_PER_SECOND: Record<SportType, number> = {
  walk: 1.4,
  hike: 1.15,
  run: 3,
  trail: 2.5,
  bike: 6.5,
  mtb: 4.5,
  "cross-country-ski": 3.5,
  swim: 0.9,
};

/**
 * Variations d'allure : une dérive lente (fatigue, second souffle), des relances et un
 * léger flottement. Les périodes sont comptées en secondes à la vitesse de base, pour
 * que chaque sport varie au même rythme.
 */
const PACE_WAVES = [
  { amplitude: 0.05, periodSeconds: 830 },
  { amplitude: 0.03, periodSeconds: 220 },
  { amplitude: 0.01, periodSeconds: 32 },
  { amplitude: 0.01, periodSeconds: 20 },
];

/** Bornes de la vitesse, côtes comprises, en part de la vitesse de base. */
export const MIN_SPEED_FACTOR = 0.75;
export const MAX_SPEED_FACTOR = 1.3;

/** Pente : -2,5 % de vitesse par % de montée, +1,2 % par % de descente, gain plafonné. */
const UPHILL_SLOWDOWN = 2.5;
const DOWNHILL_SPEEDUP = 1.2;
const MAX_DOWNHILL_GAIN = 0.08;

/** Longueur sur laquelle on lit la pente devant le coureur. */
const GRADE_LOOKAHEAD_METERS = 10;

/**
 * Relief : des ondulations de directions différentes, pour que tout trajet croise des
 * côtes. Une quinzaine de mètres de part et d'autre de la base, des pentes de 9 % au plus.
 */
const RELIEF_BASE_METERS = 45;
const RELIEF_WAVES = [
  { amplitude: 7, wavelength: 1800, angle: 0.4 },
  { amplitude: 5, wavelength: 1300, angle: 2.1 },
  { amplitude: 2.5, wavelength: 600, angle: 1.2 },
  { amplitude: 0.6, wavelength: 220, angle: 2.7 },
];

/** Un tour de la boucle de course libre dure environ 25 minutes à la vitesse de base. */
const LOOP_LAP_SECONDS = 1500;
const LOOP_POINTS = 240;

export interface GpsSimulationOptions {
  sport: SportType;
  /** Départ de la course libre. */
  origin: LngLat;
  /** Itinéraire d'une quête : la simulation le suit jusqu'à l'arrivée, puis s'arrête. */
  route?: LngLat[] | null;
  /** Graine des variations : la même graine redonne la même sortie. */
  seed: number;
}

export interface GpsSimulationCourse {
  sport: SportType;
  /** Tracé suivi : l'itinéraire de la quête, ou la boucle de course libre. */
  path: LngLat[];
  lengthMeters: number;
  /** Course libre : la boucle se répète. Quête : le coureur s'arrête à l'arrivée. */
  loops: boolean;
  /** Décalage de chaque variation d'allure, tiré de la graine. */
  phases: number[];
}

export interface GpsSimulationFix {
  coords: LngLat;
  /** Altitude arrondie au mètre (voir `simulatedAltitudeMeters`). */
  altitudeMeters: number;
  /** Pas divisé par le temps écoulé : la vitesse que le détail recalculera. */
  speedMetersPerSecond: number;
  /** Distance parcourue depuis le départ de la simulation. */
  distanceMeters: number;
  /** Arrivée de la quête atteinte : le coureur ne bouge plus. */
  finished: boolean;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Générateur pseudo-aléatoire mulberry32 : rapide, reproductible, sans dépendance. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Boucle de course libre : elle part de `origin` et y revient. Son rayon ondule pour
 * qu'elle ne soit pas un cercle, sans jamais se recouper.
 */
function freeRunLoop(
  origin: LngLat,
  lengthMeters: number,
  random: () => number,
): LngLat[] {
  const twists = [random() * 2 * Math.PI, random() * 2 * Math.PI];
  const shape: [number, number][] = [];

  for (let index = 0; index <= LOOP_POINTS; index += 1) {
    const angle = (2 * Math.PI * index) / LOOP_POINTS;
    const radius =
      1 +
      0.18 * Math.sin(2 * angle + twists[0]) +
      0.08 * Math.sin(3 * angle + twists[1]);
    shape.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
  }

  let perimeter = 0;
  for (let index = 1; index < shape.length; index += 1) {
    perimeter += Math.hypot(
      shape[index][0] - shape[index - 1][0],
      shape[index][1] - shape[index - 1][1],
    );
  }

  const scale = lengthMeters / perimeter;
  const [startEast, startNorth] = shape[0];
  const metersPerDegreeEast =
    METERS_PER_DEGREE * Math.cos(toRadians(origin[1]));

  return shape.map(([east, north]): LngLat => [
    origin[0] + ((east - startEast) * scale) / metersPerDegreeEast,
    origin[1] + ((north - startNorth) * scale) / METERS_PER_DEGREE,
  ]);
}

/** Prépare le tracé et les variations d'une simulation. */
export function createGpsSimulationCourse({
  sport,
  origin,
  route,
  seed,
}: GpsSimulationOptions): GpsSimulationCourse {
  const random = seededRandom(seed);
  const phases = PACE_WAVES.map(() => random() * 2 * Math.PI);
  const followsRoute =
    route !== null && route !== undefined && route.length > 1;
  const path = followsRoute
    ? route
    : freeRunLoop(
        origin,
        BASE_SPEED_METERS_PER_SECOND[sport] * LOOP_LAP_SECONDS,
        random,
      );

  return {
    sport,
    path,
    lengthMeters: routeLengthMeters(path),
    loops: !followsRoute,
    phases,
  };
}

/** Altitude du relief simulé en ce lieu, avant arrondi. */
function reliefMeters([longitude, latitude]: LngLat): number {
  const east = longitude * METERS_PER_DEGREE * Math.cos(toRadians(latitude));
  const north = latitude * METERS_PER_DEGREE;

  return RELIEF_WAVES.reduce((altitude, wave) => {
    const along = east * Math.cos(wave.angle) + north * Math.sin(wave.angle);
    return (
      altitude +
      wave.amplitude * Math.sin((2 * Math.PI * along) / wave.wavelength)
    );
  }, RELIEF_BASE_METERS);
}

/**
 * Altitude simulée d'un lieu, arrondie au mètre. Le D+ de l'enregistrement ne compte
 * qu'un gain de plus de 0,5 m entre deux points retenus (`workoutRecording.ts`) : une
 * pente lisse relevée chaque seconde monterait moins à chaque point et donnerait 0 m.
 * Arrondie, elle monte par marches d'un mètre, que le D+ compte exactement.
 */
export function simulatedAltitudeMeters(coords: LngLat): number {
  return Math.round(reliefMeters(coords));
}

/** Point du tracé à `distanceMeters` du départ, boucle répétée ou arrêt à l'arrivée. */
function positionAt(
  course: GpsSimulationCourse,
  distanceMeters: number,
): LngLat {
  const along = course.loops
    ? distanceMeters % course.lengthMeters
    : Math.min(distanceMeters, course.lengthMeters);

  return pointAlongRoute(course.path, along) ?? course.path[0];
}

/** Pente du relief devant le coureur, en fraction (0,05 pour 5 %). */
function gradeAt(course: GpsSimulationCourse, distanceMeters: number): number {
  const ahead = course.loops
    ? distanceMeters + GRADE_LOOKAHEAD_METERS
    : Math.min(distanceMeters + GRADE_LOOKAHEAD_METERS, course.lengthMeters);
  const run = ahead - distanceMeters;
  if (run <= 0) return 0;

  const climb =
    reliefMeters(positionAt(course, ahead)) -
    reliefMeters(positionAt(course, distanceMeters));
  return climb / run;
}

/** Vitesse du coureur à `distanceMeters` du départ, bornée autour de celle du sport. */
function speedAt(course: GpsSimulationCourse, distanceMeters: number): number {
  const base = BASE_SPEED_METERS_PER_SECOND[course.sport];
  const variation = PACE_WAVES.reduce((sum, wave, index) => {
    const wavelength = wave.periodSeconds * base;
    const angle =
      (2 * Math.PI * distanceMeters) / wavelength + course.phases[index];
    return sum + wave.amplitude * Math.sin(angle);
  }, 0);

  const grade = gradeAt(course, distanceMeters);
  const slope =
    grade > 0
      ? -UPHILL_SLOWDOWN * grade
      : Math.min(MAX_DOWNHILL_GAIN, -DOWNHILL_SPEEDUP * grade);
  const factor = Math.min(
    MAX_SPEED_FACTOR,
    Math.max(MIN_SPEED_FACTOR, 1 + variation + slope),
  );

  return base * factor;
}

/** Vitesse de base d'un sport en simulation, en m/s. */
export function simulationBaseSpeed(sport: SportType): number {
  return BASE_SPEED_METERS_PER_SECOND[sport];
}

/**
 * Fait avancer la simulation de `elapsedSeconds` depuis `distanceMeters`. Le pas suit le
 * temps réellement écoulé : un minuteur en retard ne ralentit pas le coureur. Au-delà de
 * 5 s entre deux relevés, l'enregistrement voit une coupure GPS et ne compte pas le pas :
 * l'appelant découpe donc un long retard en pas d'une seconde.
 */
export function advanceGpsSimulation(
  course: GpsSimulationCourse,
  distanceMeters: number,
  elapsedSeconds: number,
): GpsSimulationFix {
  const seconds = Math.max(0, elapsedSeconds);
  const arrived = !course.loops && distanceMeters >= course.lengthMeters;
  const step = arrived ? 0 : speedAt(course, distanceMeters) * seconds;
  const next = course.loops
    ? distanceMeters + step
    : Math.min(distanceMeters + step, course.lengthMeters);
  const coords = positionAt(course, next);

  return {
    coords,
    altitudeMeters: simulatedAltitudeMeters(coords),
    speedMetersPerSecond: seconds > 0 ? (next - distanceMeters) / seconds : 0,
    distanceMeters: next,
    finished: !course.loops && next >= course.lengthMeters,
  };
}
