import type { ActivitySeries, SeriesPoint } from "../activitySeries";
import type { SportType } from "../activityStats";
import type { TracePoint } from "../traceProjection";
import { toTracePieces } from "../trackPrivacy";
import { isSportType } from "../workoutSport";
import type { PublicPlayerDto } from "./players";
import {
  isCoordinate,
  isDateString,
  isFiniteNumber,
  isNonNegativeNumber,
  isPublicPlayer,
  isSameId,
  isUnknownArray,
} from "./validation";
import { FriendsApi } from "./friends";

/** Sortie d'un joueur dans le fil. */
export interface FriendActivityDto {
  id: string;
  player: PublicPlayerDto;
  activityType: SportType;
  startedAt: string;
  durationSeconds: number;
  distanceMeters: number;
  elevationGainMeters: number;
  /**
   * Vignette du tracé (#120) : morceaux allégés, départ et arrivée masqués par l'API.
   * `null` si le joueur ne montre pas sa carte, sans GPS ou si rien ne reste visible.
   */
  trace: TracePoint[][] | null;
}

/** Provenance d'une sortie : téléphone, montre connectée ou simulation GPS. */
export type ActivityOrigin = "phone" | "watch" | "simulation";

const ACTIVITY_ORIGINS: readonly ActivityOrigin[] = [
  "phone",
  "watch",
  "simulation",
];

/**
 * Détail d'une sortie d'ami : ni tracé ni enregistrement, seulement la série. Elle porte
 * les positions de la partie visible si le joueur montre sa carte (départ et arrivée
 * masqués par l'API), aucune sinon.
 */
export interface FriendActivityDetailDto {
  player: PublicPlayerDto;
  activity: {
    id: string;
    activityType: SportType;
    startedAt: string;
    endedAt: string;
    /** Temps actif. */
    durationSeconds: number;
    distanceMeters: number;
    elevationGainMeters: number;
    /** Temps écoulé, pauses comprises. */
    elapsedSeconds: number;
    origin: ActivityOrigin;
    /** Marque de la montre, null hors montre ou si elle n'est pas reconnue. */
    deviceName: string | null;
    xpEarned: number | null;
    /** Série arrondie par l'API, masquée ou sans positions ; [] sans GPS. */
    series: ActivitySeries;
  };
}

/** Sortie lisible du fil, ou null : un sport inconnu (API plus récente) est écarté. */
function toFriendActivity(value: unknown): FriendActivityDto | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value) ||
    typeof value.id !== "string" ||
    !("player" in value) ||
    !isPublicPlayer(value.player) ||
    !("activityType" in value) ||
    !isSportType(value.activityType) ||
    !("startedAt" in value) ||
    !isDateString(value.startedAt) ||
    !("durationSeconds" in value) ||
    !isNonNegativeNumber(value.durationSeconds) ||
    !("distanceMeters" in value) ||
    !isNonNegativeNumber(value.distanceMeters) ||
    !("elevationGainMeters" in value) ||
    !isNonNegativeNumber(value.elevationGainMeters)
  ) {
    return null;
  }

  // Une vignette illisible ne prive pas le fil de la sortie : elle s'affiche sans carte.
  const trace = "trace" in value ? toTracePieces(value.trace) : null;
  return {
    id: value.id,
    player: value.player,
    activityType: value.activityType,
    startedAt: value.startedAt,
    durationSeconds: value.durationSeconds,
    distanceMeters: value.distanceMeters,
    elevationGainMeters: value.elevationGainMeters,
    trace: trace && trace.length > 0 ? trace : null,
  };
}

function isActivityOrigin(value: unknown): value is ActivityOrigin {
  return ACTIVITY_ORIGINS.some((origin) => origin === value);
}

/** Point de série : six valeurs, une position absente (deux null) ou dans ses bornes. */
function isSeriesPoint(value: unknown): value is SeriesPoint {
  return (
    isUnknownArray(value) &&
    value.length === 6 &&
    (value[0] === null || isNonNegativeNumber(value[0])) &&
    isNonNegativeNumber(value[1]) &&
    (value[2] === null || isFiniteNumber(value[2])) &&
    (value[3] === null || isNonNegativeNumber(value[3])) &&
    ((value[4] === null && value[5] === null) ||
      isCoordinate(value[4], value[5]))
  );
}

/**
 * Série lisible : le temps et la distance cumulés ne reculent jamais d'un point au
 * suivant, d'une portion à l'autre comprise.
 */
function isActivitySeries(value: unknown): value is ActivitySeries {
  if (!isUnknownArray(value)) return false;

  let seconds = 0;
  let meters = 0;
  for (const portion of value) {
    if (!isUnknownArray(portion)) return false;

    for (const point of portion) {
      if (!isSeriesPoint(point)) return false;

      const pointSeconds = point[0];
      const pointMeters = point[1];
      if (pointMeters < meters) return false;
      if (pointSeconds !== null && pointSeconds < seconds) return false;
      meters = pointMeters;
      seconds = pointSeconds ?? seconds;
    }
  }
  return true;
}

/** Sortie partagée avec un ami : la liste blanche de l'API, série comprise. */
function isSharedActivity(
  value: unknown,
): value is FriendActivityDetailDto["activity"] {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "activityType" in value &&
    isSportType(value.activityType) &&
    "startedAt" in value &&
    isDateString(value.startedAt) &&
    "endedAt" in value &&
    isDateString(value.endedAt) &&
    "durationSeconds" in value &&
    isNonNegativeNumber(value.durationSeconds) &&
    "distanceMeters" in value &&
    isNonNegativeNumber(value.distanceMeters) &&
    "elevationGainMeters" in value &&
    isNonNegativeNumber(value.elevationGainMeters) &&
    "elapsedSeconds" in value &&
    isNonNegativeNumber(value.elapsedSeconds) &&
    "origin" in value &&
    isActivityOrigin(value.origin) &&
    "deviceName" in value &&
    (value.deviceName === null || typeof value.deviceName === "string") &&
    "xpEarned" in value &&
    (value.xpEarned === null || isNonNegativeNumber(value.xpEarned)) &&
    "series" in value &&
    isActivitySeries(value.series)
  );
}

function isFriendActivityDetail(
  value: unknown,
): value is FriendActivityDetailDto {
  return (
    typeof value === "object" &&
    value !== null &&
    "player" in value &&
    isPublicPlayer(value.player) &&
    "activity" in value &&
    isSharedActivity(value.activity)
  );
}

export class FriendActivityApi extends FriendsApi {
  /**
   * Détail d'une sortie d'un joueur dont je peux voir les activités, avec sa série
   * masquée (#120). L'API répond 404 dans tous les autres cas.
   */
  async getFriendActivity(
    playerId: string,
    activityId: string,
    signal?: AbortSignal,
  ): Promise<FriendActivityDetailDto> {
    const response = await this.authorizedFetch(
      `/api/friends/${encodeURIComponent(playerId)}/activities/${encodeURIComponent(activityId)}`,
      { method: "GET", signal },
    );
    const data: unknown = await response.json();
    if (
      !isFriendActivityDetail(data) ||
      !isSameId(data.player.id, playerId) ||
      !isSameId(data.activity.id, activityId)
    ) {
      throw new Error("Données de sortie invalides.");
    }
    return data;
  }

  /**
   * Sorties des joueurs que je suis, la plus récente en premier (20 par défaut, 50 au plus).
   * Une sortie illisible est écartée sans priver le joueur du reste du fil.
   */
  async getFriendsActivities(limit?: number): Promise<FriendActivityDto[]> {
    const params = new URLSearchParams();
    if (limit !== undefined) params.set("limit", String(limit));
    const query = params.toString();
    const res = await this.authorizedFetch(
      `/api/friends/activities${query ? `?${query}` : ""}`,
      { method: "GET" },
    );
    const data: unknown = await res.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("activities" in data) ||
      !isUnknownArray(data.activities)
    ) {
      throw new Error("Fil d’activités invalide.");
    }
    return data.activities.flatMap((activity) => {
      const valid = toFriendActivity(activity);
      return valid ? [valid] : [];
    });
  }
}
