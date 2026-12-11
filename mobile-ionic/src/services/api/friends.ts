import type { SportType } from "../activityStats";
import type { ReportReason } from "../reportReasons";
import {
  type FeaturedAchievement,
  isFeaturedAchievement,
  type TrophyRarity,
} from "./achievements";
import type { PublicPlayerDto } from "./players";
import {
  isCount,
  isNonNegativeCount,
  isNonNegativeNumber,
  isPublicPlayer,
  toTrophyRarity,
} from "./validation";
import { RaidsApi } from "./raids";

/** Bannière équipée d'un joueur (#168), seulement avec son profil complet. */
export interface ProfileBannerDto {
  id: string;
  name: string;
  /** Image d'un événement de l'administration ; `null` : bannière dessinée ou visuel neutre. */
  imageUrl: string | null;
}

function withBanner(value: unknown): { banner?: ProfileBannerDto } {
  const banner = toProfileBanner(value);
  return banner ? { banner } : {};
}

function toProfileBanner(value: unknown): ProfileBannerDto | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value && typeof value.id === "string") ||
    !("name" in value && typeof value.name === "string")
  ) {
    return null;
  }
  const imageUrl =
    "imageUrl" in value && typeof value.imageUrl === "string"
      ? value.imageUrl
      : null;
  return { id: value.id, name: value.name, imageUrl };
}

export interface FriendProfileDto {
  teamName?: string;
  featuredAchievements?: FeaturedAchievement[];
  banner?: ProfileBannerDto;
  player: PublicPlayerDto;
  following: boolean;
  followsMe: boolean;
  /**
   * Compte privé vu par quelqu'un qui n'est pas son ami : seulement l'en-tête,
   * sans abonnés, abonnements ni activité.
   */
  restricted?: boolean;
  followerCount?: number;
  followingCount?: number;
  activitySummary?: FriendActivitySummaryDto | null;
}

export interface FriendActivitySummaryDto {
  activityCount: number;
  distanceMeters: number;
  durationSeconds: number;
}

/** Trophée débloqué par un autre joueur (meilleur palier de sa famille). */
export interface FriendTrophyDto {
  id: string;
  name: string;
  description: string;
  rarity: TrophyRarity;
  /** Discipline du trophée ; `null` pour un trophée toutes disciplines. */
  sport: string | null;
}

/** Record établi dans une discipline (mètres pour une distance ou un dénivelé). */
export interface SportRecordDto {
  sport: string;
  value: number;
}

/** Vitrine d'un autre joueur : trophées acquis et records, sans sa progression. */
export interface FriendAchievementsDto {
  trophies: FriendTrophyDto[];
  /** Nombre de cartes de la collection complète. */
  collectionSize: number;
  exploits: {
    longestDistance: SportRecordDto | null;
    biggestClimb: SportRecordDto | null;
    bestWeeklyStreak: number;
    questsCompleted: number;
  };
}

/** Suggestion complète pour sa raison ; une raison inconnue (API plus récente) est écartée. */
function isSuggestedPlayer(value: unknown): value is SuggestedPlayerDto {
  if (!isPublicPlayer(value) || !("reason" in value)) return false;

  switch (value.reason) {
    case "follows-you":
      return true;
    case "main-zone":
    case "last-zone":
      return "activityCount" in value && isCount(value.activityCount);
    case "mutual-friends":
      return (
        "mutualCount" in value &&
        isCount(value.mutualCount) &&
        value.mutualCount >= 1 &&
        "viaUsername" in value &&
        typeof value.viaUsername === "string"
      );
    default:
      return false;
  }
}

function isFriendActivitySummary(
  value: unknown,
): value is FriendActivitySummaryDto {
  return (
    typeof value === "object" &&
    value !== null &&
    "activityCount" in value &&
    isNonNegativeCount(value.activityCount) &&
    "distanceMeters" in value &&
    isNonNegativeNumber(value.distanceMeters) &&
    "durationSeconds" in value &&
    isNonNegativeNumber(value.durationSeconds)
  );
}

/** Trophée lisible ; une rareté inconnue (API plus récente) s'affiche comme commune. */
function toFriendTrophy(value: unknown): FriendTrophyDto | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value) ||
    typeof value.id !== "string" ||
    !("name" in value) ||
    typeof value.name !== "string" ||
    !("description" in value) ||
    typeof value.description !== "string"
  ) {
    return null;
  }
  const sport =
    "sport" in value && typeof value.sport === "string" ? value.sport : null;
  return {
    id: value.id,
    name: value.name,
    description: value.description,
    rarity: toTrophyRarity("rarity" in value ? value.rarity : undefined),
    sport,
  };
}

function isSportRecord(value: unknown): value is SportRecordDto {
  return (
    typeof value === "object" &&
    value !== null &&
    "sport" in value &&
    typeof value.sport === "string" &&
    "value" in value &&
    isNonNegativeNumber(value.value)
  );
}

/** Joueur suggéré : actif dans ma zone principale ou dans celle de ma dernière sortie. */
/** Suggestion d'ami : le joueur à plat, avec la raison affichée sur sa carte. */
export type SuggestedPlayerDto =
  | (PublicPlayerDto & {
      /** Il me suit et je ne le suis pas encore. */
      reason: "follows-you";
    })
  | (PublicPlayerDto & {
      reason: "main-zone" | "last-zone";
      /** Nombre de ses sorties commencées dans la zone. */
      activityCount: number;
    })
  | (PublicPlayerDto & {
      /** Suivi par certains de mes amis réciproques. */
      reason: "mutual-friends";
      mutualCount: number;
      /** Pseudo de l'un d'eux, pour l'affichage. */
      viaUsername: string;
    });

export interface FriendSuggestionsDto {
  suggestions: SuggestedPlayerDto[];
  /** Faux tant que je n'ai aucune sortie GPS : pas de suggestion de proximité possible. */
  hasGpsActivity: boolean;
}

/** Ligne du classement de la guilde (moi + les joueurs que je suis). */
export interface LeaderboardEntryDto extends PublicPlayerDto {
  /** Distance des sorties du sport demandé (de tous les sports sans filtre). */
  distanceMeters: number;
  activityCount: number;
  /** Points de progression crédités par ces sorties. */
  progressPoints: number;
  /** Contribution aux défis collectifs, tous sports confondus. */
  contribution: number;
  /** 1 = premier ; à valeur égale du critère, même rang. */
  rank: number;
  isMe: boolean;
}

/** Critère du classement entre amis (`metric` de l'API). */
export type LeaderboardMetric = "distance" | "points" | "contribution";

export interface LeaderboardFilter {
  metric?: LeaderboardMetric;
  /** Ne compte que les sorties de ce sport. */
  sport?: SportType;
}

export class FriendsApi extends RaidsApi {
  /** Joueurs que je suis. */
  async getFriends(): Promise<PublicPlayerDto[]> {
    const res = await this.authorizedFetch("/api/friends", { method: "GET" });
    const data = (await res.json()) as { friends?: PublicPlayerDto[] };
    return data.friends || [];
  }

  async getFriendProfile(
    playerId: string,
    signal?: AbortSignal,
  ): Promise<FriendProfileDto> {
    const response = await this.authorizedFetch(
      `/api/friends/${encodeURIComponent(playerId)}`,
      { method: "GET", signal },
    );
    const data: unknown = await response.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("player" in data) ||
      !isPublicPlayer(data.player) ||
      !("following" in data) ||
      typeof data.following !== "boolean" ||
      !("followsMe" in data) ||
      typeof data.followsMe !== "boolean"
    ) {
      throw new Error("Réponse de profil invalide.");
    }
    const header = {
      player: data.player,
      following: data.following,
      followsMe: data.followsMe,
    };
    // Compte privé vu par quelqu'un qui n'est pas son ami : l'API ne renvoie que l'en-tête.
    if ("restricted" in data && data.restricted === true) {
      return { ...header, restricted: true };
    }
    if (
      !("followerCount" in data) ||
      !isNonNegativeCount(data.followerCount) ||
      !("followingCount" in data) ||
      !isNonNegativeCount(data.followingCount) ||
      !("activitySummary" in data) ||
      (data.activitySummary !== null &&
        !isFriendActivitySummary(data.activitySummary))
    ) {
      throw new Error("Réponse de profil invalide.");
    }
    return {
      ...header,
      followerCount: data.followerCount,
      followingCount: data.followingCount,
      activitySummary: data.activitySummary,
      ...("teamName" in data && typeof data.teamName === "string"
        ? { teamName: data.teamName }
        : {}),
      ...("featuredAchievements" in data &&
      Array.isArray(data.featuredAchievements)
        ? {
            featuredAchievements: data.featuredAchievements.filter(
              isFeaturedAchievement,
            ),
          }
        : {}),
      ...withBanner("banner" in data ? data.banner : undefined),
    };
  }

  /**
   * Trophées acquis et records d'un joueur, réservés à ses abonnés (à ses amis pour un
   * compte privé) : l'API répond 403 aux autres.
   */
  async getFriendAchievements(
    playerId: string,
    signal?: AbortSignal,
  ): Promise<FriendAchievementsDto> {
    const response = await this.authorizedFetch(
      `/api/friends/${encodeURIComponent(playerId)}/achievements`,
      { method: "GET", signal },
    );
    const data: unknown = await response.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("trophies" in data) ||
      !Array.isArray(data.trophies) ||
      !("collectionSize" in data) ||
      !isNonNegativeCount(data.collectionSize) ||
      !("exploits" in data) ||
      typeof data.exploits !== "object" ||
      data.exploits === null
    ) {
      throw new Error("Réponse de trophées invalide.");
    }
    const { exploits } = data;
    if (
      !("longestDistance" in exploits) ||
      (exploits.longestDistance !== null &&
        !isSportRecord(exploits.longestDistance)) ||
      !("biggestClimb" in exploits) ||
      (exploits.biggestClimb !== null &&
        !isSportRecord(exploits.biggestClimb)) ||
      !("bestWeeklyStreak" in exploits) ||
      !isNonNegativeCount(exploits.bestWeeklyStreak) ||
      !("questsCompleted" in exploits) ||
      !isNonNegativeCount(exploits.questsCompleted)
    ) {
      throw new Error("Réponse de trophées invalide.");
    }
    return {
      trophies: data.trophies.flatMap((trophy: unknown) => {
        const valid = toFriendTrophy(trophy);
        return valid ? [valid] : [];
      }),
      collectionSize: data.collectionSize,
      exploits: {
        longestDistance: exploits.longestDistance,
        biggestClimb: exploits.biggestClimb,
        bestWeeklyStreak: exploits.bestWeeklyStreak,
        questsCompleted: exploits.questsCompleted,
      },
    };
  }

  /** Jusqu'à 10 joueurs actifs là où je cours. */
  async getFriendSuggestions(
    signal?: AbortSignal,
  ): Promise<FriendSuggestionsDto> {
    const res = await this.authorizedFetch("/api/friends/suggestions", {
      method: "GET",
      signal,
    });
    const data: unknown = await res.json();
    const body = typeof data === "object" && data !== null ? data : {};
    return {
      suggestions:
        "suggestions" in body && Array.isArray(body.suggestions)
          ? body.suggestions.filter(isSuggestedPlayer)
          : [],
      // Une API plus ancienne ne renvoie pas l'indicateur : on n'affirme pas l'absence de sortie GPS.
      hasGpsActivity:
        !("hasGpsActivity" in body) || body.hasGpsActivity !== false,
    };
  }

  /** Classement entre moi et mes amis sur [from, to[, par critère et par sport. */
  async getFriendsLeaderboard(
    from: Date,
    to: Date,
    { metric, sport }: LeaderboardFilter = {},
  ): Promise<LeaderboardEntryDto[]> {
    const params = new URLSearchParams({
      from: from.toISOString(),
      to: to.toISOString(),
    });
    if (metric) params.set("metric", metric);
    if (sport) params.set("sport", sport);
    const res = await this.authorizedFetch(
      `/api/friends/leaderboard?${params}`,
      { method: "GET" },
    );
    const data = (await res.json()) as { leaderboard?: LeaderboardEntryDto[] };
    return data.leaderboard || [];
  }

  async followPlayer(playerId: string): Promise<void> {
    await this.authorizedFetch(`/api/friends/${encodeURIComponent(playerId)}`, {
      method: "PUT",
    });
  }

  async unfollowPlayer(playerId: string): Promise<void> {
    await this.authorizedFetch(`/api/friends/${encodeURIComponent(playerId)}`, {
      method: "DELETE",
    });
  }

  /**
   * Bloque un joueur : vous ne vous suivez plus et chacun devient introuvable pour l'autre
   * (profil, recherche, suggestions).
   */
  async blockPlayer(playerId: string): Promise<void> {
    await this.authorizedFetch(
      `/api/players/${encodeURIComponent(playerId)}/block`,
      { method: "POST" },
    );
  }

  /** Lève un blocage ; aucun suivi n'est rétabli. */
  async unblockPlayer(playerId: string): Promise<void> {
    await this.authorizedFetch(
      `/api/players/${encodeURIComponent(playerId)}/block`,
      { method: "DELETE" },
    );
  }

  /** Joueurs que j'ai bloqués, du plus récent au plus ancien. */
  async getBlockedPlayers(): Promise<PublicPlayerDto[]> {
    const res = await this.authorizedFetch("/api/players/me/blocked", {
      method: "GET",
    });
    const data = (await res.json()) as { players?: PublicPlayerDto[] };
    return data.players ?? [];
  }

  /** Signale un joueur à l'équipe, avec un motif et des précisions facultatives. */
  async reportPlayer(
    playerId: string,
    reason: ReportReason,
    message?: string,
  ): Promise<void> {
    await this.authorizedFetch(
      `/api/players/${encodeURIComponent(playerId)}/reports`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(message ? { reason, message } : { reason }),
      },
    );
  }
}
