import type { ActivityAnalysis } from "./activityAnalysis";
import type { ActivityDetailData } from "../../services/activityDetail";
import {
  seriesFromCoordinates,
  seriesFromRecording,
  type ActivitySeries,
  type SeriesPoint,
} from "../../services/activitySeries";
import { usesSpeed } from "../../services/activityStats";
import type {
  ActivityOrigin,
  FriendActivityDetailDto,
} from "../../services/apiClient";
import {
  chartLength,
  chartSpecs,
  nearestIndexByMeters,
  type ChartPoint,
} from "./chartGeometry";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import {
  formatElevationMeters,
  formatPaceOrSpeed,
} from "../../services/friendActivityFormat";
import { haversineMeters } from "../../services/geo";
import { formatProgressPoints } from "../../services/progressPoints";
import { MIN_FOLLOWER_TRACE_METERS } from "../../services/trackPrivacy";
import type { TracePoint, TracePortion } from "../../services/traceProjection";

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

/**
 * Ce que les abonnés du propriétaire voient de la carte d'une sortie (#120) :
 * - `owner-only` : rien, sa carte leur est cachée ;
 * - `too-short` : rien, la sortie fait moins de 200 m ;
 * - `hidden` : rien, il reste moins de 200 m hors des zones masquées ;
 * - `partial` : le tracé sans son départ ni son arrivée ;
 * - `full` : tout le tracé, aucune distance n'étant masquée.
 */
export type FollowerView =
  "owner-only" | "too-short" | "hidden" | "partial" | "full";

/**
 * Bloc de la carte : le tracé, ou son absence. Le propriétaire voit toute la carte ; un
 * abonné ne reçoit que la partie hors des zones masquées autour du départ et de
 * l'arrivée, si le propriétaire la lui montre (#120).
 */
export type TraceDisplay =
  | {
      kind: "map";
      portions: TracePortion[];
      /** Propriétaire : la partie que voient ses abonnés, en trait plein sur le reste. */
      sharedPortions?: TracePortion[];
      /** Propriétaire : ce que voient ses abonnés ; absent tant que l'API ne l'a pas dit. */
      followerView?: FollowerView;
    }
  | { kind: "none" };

/**
 * Écart de longueur sous lequel les abonnés voient tout le tracé. Le plus petit masquage
 * (100 m) cache au moins 100 m autour du départ ; l'arrondi des positions envoyées par
 * l'API ne change la longueur que de quelques mètres.
 */
const FULLY_SHARED_TOLERANCE_METERS = 20;

function positionOf(point: SeriesPoint | undefined): TracePoint | null {
  if (!point) return null;
  const [, , , , longitude, latitude] = point;
  return longitude === null || latitude === null ? null : [longitude, latitude];
}

/**
 * Suites de points dont la position est connue. Une pause ou une coupure GPS sépare
 * toujours deux suites : la carte ne les relie jamais.
 */
export function tracePortions(series: ActivitySeries): TracePortion[] {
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

function traceLengthMeters(portions: TracePortion[]): number {
  let meters = 0;
  for (const { points } of portions) {
    for (let index = 1; index < points.length; index += 1) {
      meters += haversineMeters(points[index - 1], points[index]);
    }
  }
  return meters;
}

/**
 * Carte du propriétaire, avec son départ et son arrivée ; rien sans tracé dessinable.
 * `followerTrace` (API) dit ce qu'en voient ses abonnés : `null` si sa carte leur est
 * cachée, absent pour une sortie qui attend l'envoi.
 */
export function traceDisplay(
  series: ActivitySeries,
  followerTrace?: TracePoint[][] | null,
): TraceDisplay {
  const portions = tracePortions(series);
  if (!hasDrawableTrace(portions)) return { kind: "none" };

  const map = { kind: "map", portions } as const;
  if (followerTrace === undefined) return map;
  if (followerTrace === null) return { ...map, followerView: "owner-only" };

  const sharedPortions = followerTrace
    .filter((points) => points.length >= 2)
    .map((points) => ({ points }));
  const totalMeters = traceLengthMeters(portions);
  // Carte montrée mais rien de visible : tout le tracé passe en pointillés, comme la
  // partie cachée d'une carte partielle, sinon le trait plein laisserait croire l'inverse.
  if (!hasDrawableTrace(sharedPortions)) {
    return {
      ...map,
      sharedPortions: [],
      followerView:
        totalMeters < MIN_FOLLOWER_TRACE_METERS ? "too-short" : "hidden",
    };
  }

  const hiddenMeters = totalMeters - traceLengthMeters(sharedPortions);
  return hiddenMeters < FULLY_SHARED_TOLERANCE_METERS
    ? { ...map, followerView: "full" }
    : { ...map, sharedPortions, followerView: "partial" };
}

/**
 * Carte d'une sortie d'ami : les positions de sa série, que l'API envoie hors des zones
 * masquées si le joueur montre sa carte. Ses pastilles marquent les bouts visibles du
 * tracé, pas le vrai départ ; null sans tracé, pour ne rien afficher.
 */
export function friendTraceDisplay(
  series: ActivitySeries,
): TraceDisplay | null {
  const portions = tracePortions(series);
  return hasDrawableTrace(portions) ? { kind: "map", portions } : null;
}

/**
 * Position du curseur des graphiques sur la carte : le point de la série le plus proche
 * de la distance pointée, ou null sans curseur ou si ce point n'a pas de position.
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
  /** Récompense (points de progression) : texte doré. */
  reward?: boolean;
  /** Mesure du relief (dénivelés, altitudes), regroupée sous son intertitre. */
  relief?: boolean;
  /**
   * Colonne sous le grand chiffre que la mesure complète : « start » sous l'allure (ou la
   * vitesse) moyenne, « end » sous le temps actif. Dans le relief : dénivelés à gauche,
   * altitudes à droite.
   */
  column?: "start" | "end";
}

const PACE_OR_SPEED_UNITS = [" km/h", "/100 m", "/km"];

/** Unités de la forme courte des points de progression, précédées d'une espace insécable. */
const PROGRESS_POINT_UNITS = ["\u00a0pts", "\u00a0pt"];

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

/** Texte affiché d'une mesure : deux mesures au même texte font doublon. */
const partsText = (parts: MeasurePart[]) =>
  parts.map((part) => part.text).join("");

const ZERO_ELEVATION = partsText(elevationParts(0));

/**
 * D+, puis D− : le relief mesuré sur la série, jamais dans l'eau. Un dénivelé de 0 m
 * n'apprend rien (les altitudes disent déjà que la sortie est plate) : il est omis.
 */
function climbMeasures(
  facts: OutingFacts,
  analysis: ActivityAnalysis,
): DetailMeasure[] {
  const measures: DetailMeasure[] = [];
  if (showsElevationGain(facts, analysis)) {
    measures.push({
      label: "Dénivelé positif",
      parts: elevationParts(facts.elevationGainMeters),
      column: "start",
    });
  }

  const { elevation } = analysis;
  if (elevation && facts.activityType !== "swim") {
    measures.push({
      label: "Dénivelé négatif",
      parts: elevationParts(elevation.lossMeters),
      column: "start",
    });
  }
  return measures.filter(
    (measure) => partsText(measure.parts) !== ZERO_ELEVATION,
  );
}

/**
 * Temps écoulé et temps en pause, seulement s'il y a eu une pause : sans elle, le temps
 * écoulé répète le temps actif et la pause vaut « 0 min 00 s ».
 */
function timeMeasures(facts: OutingFacts): DetailMeasure[] {
  const elapsedParts = durationParts(facts.elapsedSeconds);
  if (partsText(elapsedParts) === partsText(durationParts(facts.activeSeconds)))
    return [];

  const elapsed: DetailMeasure = {
    label: "Temps écoulé",
    parts: elapsedParts,
    column: "end",
  };
  if (!facts.showsPause) return [elapsed];

  const pauseSeconds = Math.max(0, facts.elapsedSeconds - facts.activeSeconds);
  return [
    elapsed,
    {
      label: "Temps en pause",
      parts: durationParts(pauseSeconds),
      column: "end",
    },
  ];
}

function altitudeMeasures(
  facts: OutingFacts,
  analysis: ActivityAnalysis,
): DetailMeasure[] {
  const { elevation } = analysis;
  if (!elevation || facts.activityType === "swim") return [];

  const min = altitudeParts(elevation.minMeters);
  const max = altitudeParts(elevation.maxMeters);
  // Sortie plate : une seule altitude plutôt que deux valeurs identiques.
  if (partsText(min) === partsText(max))
    return [{ label: "Altitude", parts: min, column: "end" }];

  return [
    { label: "Altitude maximale", parts: max, column: "end" },
    { label: "Altitude minimale", parts: min, column: "end" },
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
      column: "start",
    },
  ];
}

/**
 * Points de progression gagnés : « +14 pts ». Le libellé de la mesure donne la forme
 * longue, lue juste avant la valeur par les lecteurs d'écran.
 */
function rewardMeasures(facts: OutingFacts): DetailMeasure[] {
  if (facts.xpEarned === null) return [];

  const points = formatProgressPoints(facts.xpEarned, {
    form: "short",
    signed: true,
  });
  return [
    {
      label: "Points de progression",
      parts: splitUnit(points, PROGRESS_POINT_UNITS),
      reward: true,
    },
  ];
}

/**
 * Les mesures plus discrètes, sous les grands chiffres, chacune sous celle qu'elle
 * complète : l'allure maximale sous l'allure moyenne, les temps sous le temps actif.
 * Viennent ensuite le relief, regroupé, puis les points de progression.
 */
export function secondaryMeasures(
  facts: OutingFacts,
  analysis: ActivityAnalysis,
): DetailMeasure[] {
  // Relief en deux colonnes : dénivelés à gauche, altitudes à droite. Sans dénivelé,
  // les altitudes reprennent toute la largeur.
  const climb = climbMeasures(facts, analysis);
  const altitudes = altitudeMeasures(facts, analysis).map((measure) =>
    climb.length > 0 ? measure : { ...measure, column: undefined },
  );
  const relief = [...climb, ...altitudes].map((measure) => ({
    ...measure,
    relief: true,
  }));

  return [
    ...topSpeedMeasures(facts, analysis),
    ...timeMeasures(facts),
    ...relief,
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
