import type { ActivityAnalysis } from "./activityAnalysis";
import type { ActivityDetailData } from "./activityDetail";
import {
  seriesFromCoordinates,
  seriesFromRecording,
  type ActivitySeries,
  type SeriesPoint,
} from "./activitySeries";
import { usesSpeed } from "./activityStats";
import type { ActivityOrigin, FriendActivityDetailDto } from "./apiClient";
import {
  chartLength,
  chartSpecs,
  nearestIndexByMeters,
  type ChartPoint,
} from "./chartGeometry";
import { formatMetricNumber } from "./formatMetricNumber";
import {
  formatElevationMeters,
  formatPaceOrSpeed,
} from "./friendActivityFormat";
import type { TracePoint, TracePortion } from "./traceProjection";

/**
 * Fonctions pures du détail d'une sortie, partagé par le propriétaire et ses amis :
 * séries, carte, curseur, mesures affichées et dates.
 */

// ---------------------------------------------------------------------------
// Série
// ---------------------------------------------------------------------------

/**
 * Série de la sortie du joueur connecté, avant arrondi : son enregistrement, sinon son
 * tracé, comme l'API la construit pour ses amis.
 */
export function ownerRawSeries(
  activity: Pick<ActivityDetailData, "recording" | "coordinates">,
): ActivitySeries {
  return activity.recording
    ? seriesFromRecording(activity.recording)
    : seriesFromCoordinates(activity.coordinates);
}

/** Distance du dernier point de la série : la longueur de l'axe des graphiques. */
export function seriesEndMeters(series: ActivitySeries): number {
  for (let index = series.length - 1; index >= 0; index -= 1) {
    const last = series[index].at(-1);
    if (last) return last[1];
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Carte
// ---------------------------------------------------------------------------

/** Ce que la légende de la carte explique du masquage. */
export type MapLegend =
  | { kind: "hidden-for-friends"; radiusMeters: number }
  | { kind: "visible-to-friends" }
  | { kind: "ends-masked" };

/**
 * Bloc de la carte : le tracé, ou la raison de son absence (« masked » : le GPS existe
 * mais tout est masqué pour l'ami qui regarde).
 */
export type TraceDisplay =
  | {
      kind: "map";
      portions: TracePortion[];
      /** Marqueurs de départ et d'arrivée, absents quand ils sont masqués. */
      endMarkers: boolean;
      legend: MapLegend | null;
    }
  | { kind: "masked" }
  | { kind: "none" };

function positionOf(point: SeriesPoint | undefined): TracePoint | null {
  if (!point) return null;
  const [, , , , longitude, latitude] = point;
  return longitude === null || latitude === null ? null : [longitude, latitude];
}

/** Point déjà placé dans une suite, avec son état pour les amis. */
interface PlacedPoint {
  position: TracePoint;
  hidden: boolean;
}

/**
 * Découpe une portion en suites visibles et masquées. Un pas est masqué dès qu'une de ses
 * extrémités l'est : les traits pleins sont exactement ce que voient les amis. Deux suites
 * voisines partagent leur point de jonction, pour un trait continu.
 */
function splitByVisibility(
  portion: SeriesPoint[],
  maskedPortion: SeriesPoint[],
): TracePortion[] {
  const runs: TracePortion[] = [];
  let run: TracePortion | null = null;
  let previous: PlacedPoint | null = null;

  for (let index = 0; index < portion.length; index += 1) {
    const position = positionOf(portion[index]);
    if (position === null) {
      run = null;
      previous = null;
      continue;
    }

    const hidden = positionOf(maskedPortion[index]) === null;
    if (previous !== null) {
      const stepHidden = previous.hidden || hidden;
      if (run === null || run.hidden !== stepHidden) {
        run = { points: [previous.position], hidden: stepHidden };
        runs.push(run);
      }
      run.points.push(position);
    }
    previous = { position, hidden };
  }

  return runs;
}

/**
 * Carte du propriétaire : toute la sortie, la partie masquée pour ses amis en pointillés.
 * `masked` est la même série passée par `maskSeries` : un point est masqué si sa position
 * y devient nulle. Une pause ou une coupure GPS sépare toujours deux suites.
 */
export function ownerTracePortions(
  series: ActivitySeries,
  masked: ActivitySeries,
): TracePortion[] {
  return series.flatMap((portion, index) =>
    splitByVisibility(portion, masked[index] ?? []),
  );
}

/** Carte d'un ami : les suites de points dont la position est connue. */
export function friendTracePortions(series: ActivitySeries): TracePortion[] {
  const runs: TracePortion[] = [];

  for (const portion of series) {
    let run: TracePoint[] = [];
    for (const point of portion) {
      const position = positionOf(point);
      if (position !== null) {
        run.push(position);
        continue;
      }
      if (run.length >= 2) runs.push({ points: run });
      run = [];
    }
    if (run.length >= 2) runs.push({ points: run });
  }

  return runs;
}

/** Vrai si une portion trace un trait : deux points distincts au moins. */
export function hasDrawableTrace(portions: TracePortion[]): boolean {
  return portions.some(({ points }) =>
    points.some(
      ([longitude, latitude]) =>
        longitude !== points[0][0] || latitude !== points[0][1],
    ),
  );
}

function hasMaskedPositions(series: ActivitySeries): boolean {
  return series.some((portion) =>
    portion.some((point) => positionOf(point) === null),
  );
}

/** Carte du propriétaire, avec ses marqueurs : la légende dit ce que voient ses amis. */
export function ownerTraceDisplay(
  portions: TracePortion[],
  radiusMeters: number,
): TraceDisplay {
  if (!hasDrawableTrace(portions)) return { kind: "none" };

  const hasHiddenPart = portions.some((portion) => portion.hidden === true);
  return {
    kind: "map",
    portions,
    endMarkers: true,
    legend: hasHiddenPart
      ? { kind: "hidden-for-friends", radiusMeters }
      : { kind: "visible-to-friends" },
  };
}

/**
 * Carte d'une sortie refusée par le serveur : elle ne sera jamais envoyée, donc ses amis
 * ne la verront pas. Rien n'y est masqué et la légende n'a rien à expliquer.
 */
export function unsharedTraceDisplay(series: ActivitySeries): TraceDisplay {
  const display = ownerTraceDisplay(ownerTracePortions(series, series), 0);
  return display.kind === "map" ? { ...display, legend: null } : display;
}

/**
 * Carte d'un ami. Avec un rayon, ni marqueur (il montrerait une fausse extrémité) ni
 * valeur du rayon : la légende dit seulement que le départ et l'arrivée sont masqués.
 */
export function friendTraceDisplay(
  series: ActivitySeries,
  portions: TracePortion[],
  radiusMeters: number,
): TraceDisplay {
  if (!hasDrawableTrace(portions)) {
    return hasMaskedPositions(series) ? { kind: "masked" } : { kind: "none" };
  }

  const masksEnds = radiusMeters > 0;
  return {
    kind: "map",
    portions,
    endMarkers: !masksEnds,
    legend: masksEnds ? { kind: "ends-masked" } : null,
  };
}

/**
 * Rayon écrit comme dans le réglage (« 200 m », « 1 km ») ; une espace insécable garde le
 * nombre et son unité sur la même ligne.
 */
function radiusText(meters: number): string {
  return distanceParts(meters)
    .map(({ text, unit }) => (unit ? text.replace(" ", "\u00a0") : text))
    .join("");
}

/** Texte de la légende. Le rayon n'apparaît que pour le propriétaire. */
export function mapLegendText(legend: MapLegend): string {
  switch (legend.kind) {
    case "hidden-for-friends":
      return `Pointillés : masqué pour tes amis (${radiusText(legend.radiusMeters)} autour du départ et de l'arrivée)`;
    case "visible-to-friends":
      return "Tes amis voient tout le tracé.";
    case "ends-masked":
      return "Départ et arrivée masqués";
  }
}

/**
 * Position du curseur des graphiques sur la carte : le point de la série le plus proche
 * de la distance pointée, ou null sans curseur ou si ce point est masqué.
 */
export function cursorPosition(
  points: readonly SeriesPoint[],
  meters: number | null,
): TracePoint | null {
  if (meters === null || !Number.isFinite(meters)) return null;

  const index = nearestIndexByMeters(points, meters, (point) => point[1]);
  return index < 0 ? null : positionOf(points[index]);
}

// ---------------------------------------------------------------------------
// Faits de la sortie
// ---------------------------------------------------------------------------

/** Ce que le détail affiche d'une sortie, qu'elle soit au joueur connecté ou à un ami. */
export interface OutingFacts {
  activityType: string;
  startedAt: string;
  endedAt: string;
  distanceMeters: number;
  /** Temps actif, pauses exclues (s). */
  activeSeconds: number;
  /** Temps écoulé, pauses comprises (s). */
  elapsedSeconds: number;
  elevationGainMeters: number;
  /** Nom de la montre, « Montre connectée », « Simulation GPS » ou « Téléphone ». */
  source: string;
  /** Séance importée d'une montre : elle peut n'avoir mesuré ni altitude ni pause. */
  fromWatch: boolean;
  /** Vrai quand l'appli a chronométré les pauses de la sortie. */
  showsPause: boolean;
  /** XP créditée par le serveur, null quand elle ne s'affiche pas. */
  xpEarned: number | null;
}

/** Libellé de la provenance d'une sortie. */
function sourceLabel(origin: ActivityOrigin, deviceName: string | null) {
  if (origin === "watch") return deviceName?.trim() || "Montre connectée";
  return origin === "simulation" ? "Simulation GPS" : "Téléphone";
}

function ownerOrigin(activity: ActivityDetailData): ActivityOrigin {
  if (activity.external) return "watch";
  const simulated = activity.recording?.samples.some(
    (sample) => sample.source === "simulation",
  );
  return simulated ? "simulation" : "phone";
}

function secondsBetween(startedAt: string, endedAt: string): number {
  return (Date.parse(endedAt) - Date.parse(startedAt)) / 1000;
}

/**
 * Sortie du joueur connecté. Les temps viennent de l'enregistrement quand il existe ; l'XP
 * ne s'affiche qu'une fois la sortie acceptée par le serveur.
 */
export function ownerOutingFacts(activity: ActivityDetailData): OutingFacts {
  const { recording } = activity;
  const settled = !activity.pendingSync && !activity.syncRejection;

  return {
    activityType: activity.activityType,
    startedAt: activity.startedAt,
    endedAt: activity.endedAt,
    distanceMeters: activity.distanceMeters,
    activeSeconds: recording
      ? recording.activeDurationMs / 1000
      : activity.durationSeconds,
    elapsedSeconds: recording
      ? recording.elapsedDurationMs / 1000
      : secondsBetween(activity.startedAt, activity.endedAt),
    elevationGainMeters: activity.elevationGainMeters,
    source: sourceLabel(
      ownerOrigin(activity),
      activity.external?.deviceName ?? null,
    ),
    fromWatch: activity.external !== undefined,
    showsPause: recording !== undefined,
    xpEarned:
      settled && activity.xpEarned !== undefined ? activity.xpEarned : null,
  };
}

/** Sortie d'un ami, telle que l'API la partage. */
export function friendOutingFacts(
  activity: FriendActivityDetailDto["activity"],
): OutingFacts {
  return {
    activityType: activity.activityType,
    startedAt: activity.startedAt,
    endedAt: activity.endedAt,
    distanceMeters: activity.distanceMeters,
    activeSeconds: activity.durationSeconds,
    elapsedSeconds: activity.elapsedSeconds,
    elevationGainMeters: activity.elevationGainMeters,
    source: sourceLabel(activity.origin, activity.deviceName),
    fromWatch: activity.origin === "watch",
    showsPause: activity.origin !== "watch",
    xpEarned: activity.xpEarned,
  };
}

// ---------------------------------------------------------------------------
// Mesures affichées
// ---------------------------------------------------------------------------

/** Morceau d'une mesure : un nombre, ou une unité affichée en plus petit. */
export interface MeasurePart {
  text: string;
  unit: boolean;
}

export interface DetailMeasure {
  label: string;
  /** Mis bout à bout, les morceaux donnent le texte de la mesure : « 10 km ». */
  parts: MeasurePart[];
  /** Récompense de jeu (XP) : texte doré. */
  reward?: boolean;
}

const PACE_OR_SPEED_UNITS = [" km/h", "/100 m", "/km"];

const valuePart = (text: string): MeasurePart => ({ text, unit: false });
const unitPart = (text: string): MeasurePart => ({ text, unit: true });

/** Texte complet d'une mesure, tel qu'il se lit. */
export function measureText(measure: DetailMeasure): string {
  return measure.parts.map((part) => part.text).join("");
}

/** Sépare l'unité d'un texte déjà formaté ; sans unité connue, tout reste nombre. */
function splitUnit(text: string, units: readonly string[]): MeasurePart[] {
  const unit = units.find((candidate) => text.endsWith(candidate));
  return unit
    ? [valuePart(text.slice(0, -unit.length)), unitPart(unit)]
    : [valuePart(text)];
}

const finiteOrZero = (value: number) =>
  Number.isFinite(value) ? Math.max(0, value) : 0;

/** « 750 m » sous le kilomètre, sinon « 10 km » ou « 1,28 km ». */
export function distanceParts(meters: number): MeasurePart[] {
  const rounded = Math.round(finiteOrZero(meters));
  if (rounded < 1000) {
    return [valuePart(formatMetricNumber(rounded)), unitPart(" m")];
  }

  const kilometers = formatMetricNumber(finiteOrZero(meters) / 1000, {
    maximumFractionDigits: 2,
  });
  return [valuePart(kilometers), unitPart(" km")];
}

/** « 52 min 11 s », ou « 1 h 02 min 05 s » à partir d'une heure. */
export function durationParts(totalSeconds: number): MeasurePart[] {
  const total = Math.round(finiteOrZero(totalSeconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");

  if (hours === 0) {
    return [
      valuePart(String(minutes)),
      unitPart(" min "),
      valuePart(seconds),
      unitPart(" s"),
    ];
  }
  return [
    valuePart(String(hours)),
    unitPart(" h "),
    valuePart(String(minutes).padStart(2, "0")),
    unitPart(" min "),
    valuePart(seconds),
    unitPart(" s"),
  ];
}

/** Allure ou vitesse moyenne, au format du fil des amis. */
function paceOrSpeedParts(
  activityType: string,
  meters: number,
  seconds: number,
): MeasurePart[] {
  return splitUnit(
    formatPaceOrSpeed(activityType, meters, seconds),
    PACE_OR_SPEED_UNITS,
  );
}

/** Altitude au mètre, négative sous le niveau de la mer, sans « -0 ». */
function altitudeParts(meters: number): MeasurePart[] {
  return [
    valuePart(formatMetricNumber(Math.round(meters) || 0)),
    unitPart(" m"),
  ];
}

function elevationParts(meters: number): MeasurePart[] {
  return splitUnit(formatElevationMeters(meters), [" m"]);
}

/** Les trois grands chiffres : distance, allure (ou vitesse) et temps actif. */
export function primaryMeasures(facts: OutingFacts): DetailMeasure[] {
  const { activityType, distanceMeters, activeSeconds } = facts;

  return [
    { label: "Distance", parts: distanceParts(distanceMeters) },
    {
      label: usesSpeed(activityType) ? "Vitesse moyenne" : "Allure moyenne",
      parts: paceOrSpeedParts(activityType, distanceMeters, activeSeconds),
    },
    { label: "Temps actif", parts: durationParts(activeSeconds) },
  ];
}

/**
 * Le D+ n'a pas de sens dans l'eau. Une montre qui ne mesure pas l'altitude envoie 0 :
 * mieux vaut ne rien afficher qu'un faux « 0 m ».
 */
function showsElevationGain(
  facts: OutingFacts,
  analysis: ActivityAnalysis,
): boolean {
  if (facts.activityType === "swim") return false;
  const unmeasured =
    facts.fromWatch &&
    analysis.elevation === null &&
    facts.elevationGainMeters === 0;
  return !unmeasured;
}

/** D+, puis D− : le relief mesuré sur la série, jamais dans l'eau. */
function climbMeasures(
  facts: OutingFacts,
  analysis: ActivityAnalysis,
): DetailMeasure[] {
  const measures: DetailMeasure[] = [];
  if (showsElevationGain(facts, analysis)) {
    measures.push({
      label: "Dénivelé positif",
      parts: elevationParts(facts.elevationGainMeters),
    });
  }

  const { elevation } = analysis;
  if (elevation && facts.activityType !== "swim") {
    measures.push({
      label: "Dénivelé négatif",
      parts: elevationParts(elevation.lossMeters),
    });
  }
  return measures;
}

function timeMeasures(facts: OutingFacts): DetailMeasure[] {
  const elapsed = {
    label: "Temps écoulé",
    parts: durationParts(facts.elapsedSeconds),
  };
  if (!facts.showsPause) return [elapsed];

  const pauseSeconds = Math.max(0, facts.elapsedSeconds - facts.activeSeconds);
  return [
    elapsed,
    { label: "Temps en pause", parts: durationParts(pauseSeconds) },
  ];
}

function altitudeMeasures(
  facts: OutingFacts,
  analysis: ActivityAnalysis,
): DetailMeasure[] {
  const { elevation } = analysis;
  if (!elevation || facts.activityType === "swim") return [];

  return [
    { label: "Altitude minimale", parts: altitudeParts(elevation.minMeters) },
    { label: "Altitude maximale", parts: altitudeParts(elevation.maxMeters) },
  ];
}

/**
 * Allure maximale, ou vitesse maximale pour le vélo, le VTT et le ski de fond. La vitesse
 * en m/s est la distance parcourue en une seconde : le format du fil s'applique tel quel.
 */
function topSpeedMeasures(
  facts: OutingFacts,
  analysis: ActivityAnalysis,
): DetailMeasure[] {
  const speed = analysis.maxSpeedMetersPerSecond;
  if (speed === null || !(speed > 0)) return [];

  const { activityType } = facts;
  return [
    {
      label: usesSpeed(activityType) ? "Vitesse maximale" : "Allure maximale",
      parts: paceOrSpeedParts(activityType, speed, 1),
    },
  ];
}

function rewardMeasures(facts: OutingFacts): DetailMeasure[] {
  if (facts.xpEarned === null) return [];

  return [
    {
      label: "Expérience",
      parts: [
        valuePart(`+${formatMetricNumber(facts.xpEarned)}`),
        unitPart(" XP"),
      ],
      reward: true,
    },
  ];
}

/** Les mesures plus discrètes, sous les grands chiffres. */
export function secondaryMeasures(
  facts: OutingFacts,
  analysis: ActivityAnalysis,
): DetailMeasure[] {
  return [
    ...climbMeasures(facts, analysis),
    ...timeMeasures(facts),
    ...altitudeMeasures(facts, analysis),
    ...topSpeedMeasures(facts, analysis),
    ...rewardMeasures(facts),
  ];
}

/** Vrai si un des graphiques de la sortie a une valeur à tracer. */
export function hasChartValues(
  points: ChartPoint[],
  activityType: string,
): boolean {
  if (chartLength(points) <= 0) return false;

  return chartSpecs(activityType).some((spec) =>
    points.some(
      (point) => Number.isFinite(point.meters) && spec.valueOf(point) !== null,
    ),
  );
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const momentFormat = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const timeFormat = new Intl.DateTimeFormat("fr-FR", {
  hour: "2-digit",
  minute: "2-digit",
});

const UNKNOWN_DATE = "Date inconnue";

function validDate(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date : null;
}

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** « Mercredi 18 novembre 2026 à 12:06 », en heure locale. */
export function formatStartMoment(startedAt: string): string {
  const start = validDate(startedAt);
  if (!start) return UNKNOWN_DATE;

  const text = momentFormat.format(start);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** « à 12:15 », ou « le jeudi 19 novembre 2026 à 00:15 » si la sortie finit un autre jour. */
export function formatArrivalMoment(
  startedAt: string,
  endedAt: string,
): string {
  const start = validDate(startedAt);
  const end = validDate(endedAt);
  if (!start || !end) return UNKNOWN_DATE;

  return sameLocalDay(start, end)
    ? `à ${timeFormat.format(end)}`
    : `le ${momentFormat.format(end)}`;
}
