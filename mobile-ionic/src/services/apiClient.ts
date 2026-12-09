import type { ActivityRecording } from "../data/activityRecording";
import { isActivityDetail, isPrivacyRadius } from "./activityDetail";
import type {
  ActivitySeries,
  PrivacyRadiusMeters,
  SeriesPoint,
} from "./activitySeries";
import {
  isLibraryRoute,
  isNearbyLibraryRoute,
  type LibraryRouteDto,
  type NearbyLibraryRouteDto,
  type RouteRadiusKm,
  type RouteSort,
} from "./libraryRoutes";
import type { PracticedSport } from "./practicedSports";
import type { SportType } from "./activityStats";
import type { ReportReason } from "./reportReasons";
import type { PrivacyKind, PrivacyRequest } from "./privacyRequests";
import {
  toDuel,
  toDuelDetail,
  toMyTeam,
  toReceivedTeamInvitation,
  toSentTeamInvitation,
  toTeamLeaderboard,
  toTeamProfile,
  toTeamSportSchedule,
  toTeamSummary,
  toValidList,
  type DuelDetailDto,
  type DuelDto,
  type DuelProposalDto,
  type MyTeamDto,
  type NewTeamDto,
  type ReceivedTeamInvitationDto,
  type SentTeamInvitationDto,
  type TeamLeaderboardDto,
  type TeamProfileDto,
  type TeamSportScheduleDto,
  type TeamSummaryDto,
} from "./teamsDto";
import { isSportType } from "./workoutSport";
import type {
  LiveRaid,
  RaidBatch,
  RaidJobStatus,
  RaidReceipt,
} from "../data/liveRaid";

/** Séance importée depuis le magasin santé du téléphone (sert au dédoublonnage côté API). */
export interface ExternalActivityRef {
  source: "health-connect" | "apple-health";
  id: string;
  /** Montre d'origine si connue (ex. « Garmin Forerunner 255 »). */
  deviceName?: string;
}

export interface AchievementDto {
  id: string;
  name: string;
  description: string;
  progress: number;
  target: number;
  familyId: string | null;
  rarity: string | null;
  sport?: string | null;
  unit?:
    | "count"
    | "meters"
    | "elevation"
    | "seconds"
    | "days"
    | "weeks"
    | "sports"
    | "activities";
  obtainedAt?: string | null;
  xpReward: number;
  status: "locked" | "claimable" | "claimed";
}

export interface FeaturedAchievement {
  id: string;
  tierId?: string;
  name: string;
  rarity: string | null;
  description?: string;
}

function isFeaturedAchievement(value: unknown): value is FeaturedAchievement {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "name" in value &&
    typeof value.name === "string" &&
    (!("description" in value) || typeof value.description === "string") &&
    "rarity" in value &&
    (value.rarity === null || typeof value.rarity === "string")
  );
}

export interface AchievementCollection {
  achievements: AchievementDto[];
  longestRunMeters: number;
}

/** Erreur HTTP renvoyée par l'API (le statut permet de distinguer rejet et panne). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly teamProfileCooldown?: {
      field: "name" | "avatar";
      availableAt: string;
    },
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** L'activité a déjà été importée : l'API l'a refusée sans recréditer d'XP (HTTP 409). */
export class ActivityAlreadyImportedError extends ApiError {
  constructor(readonly activityId: string | undefined) {
    super("Activity already imported", 409);
    this.name = "ActivityAlreadyImportedError";
  }
}

/**
 * Données d'une course à soumettre pour enregistrement.
 */
export interface SaveActivityDto {
  clientActivityId?: string;
  /** Type d'activité physique */
  activityType: SportType;
  /** Horodatage ISO de début */
  startedAt: string;
  /** Horodatage ISO de fin */
  endedAt: string;
  /** Durée active de l'entraînement en secondes */
  durationSeconds: number;
  /** Distance cumulée en mètres */
  distanceMeters: number;
  /** Dénivelé positif cumulé en mètres */
  elevationGainMeters?: number;
  /** Liste ordonnée des coordonnées géographiques GPS du tracé */
  coordinates?: [longitude: number, latitude: number][];
  recording?: ActivityRecording;
  /** Renseigné pour une séance importée depuis une montre. */
  external?: ExternalActivityRef;
}

/**
 * Résultat retourné par l'API lors de l'enregistrement réussi d'une sortie.
 */
export interface ActivitySaveResult {
  /** Identifiant unique de l'activité enregistrée */
  activityId: string;
  /** Points d'XP attribués pour cette sortie */
  xpEarned: number;
  /** Nouveau niveau du joueur */
  newLevel: number;
  /** Niveau précédent du joueur */
  previousLevel: number;
  /** Vrai si la course a déclenché une montée de niveau */
  levelUp: boolean;
  /** Expérience totale cumulée */
  totalExperience: number;
  /** Distance enregistrée */
  distanceMeters: number;
  /** Durée enregistrée */
  durationSeconds: number;
}

/** Longueur maximale de l'objectif libre (même limite que l'API). */
export const COACH_GOAL_MAX_LENGTH = 200;

export interface CoachSettingsDto {
  coachEnabled: boolean;
  /** Objectif libre (« Courir un marathon »), `null` sans objectif. */
  coachGoalText: string | null;
  /** Date de course facultative, AAAA-MM-JJ. */
  coachRaceDate: string | null;
}

export interface CoachWeeklySummaryDto {
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  activityCount: number;
  elevationGainMeters: number;
}

export interface CoachWeeklyReportDto {
  id: string;
  playerId: string;
  year: number;
  weekNumber: number;
  summary: CoachWeeklySummaryDto;
  /** Objectif du joueur au moment du bilan. */
  goal: { text: string | null; raceDate: string | null };
  /** Conseils calculés par le serveur, affichés tels quels. */
  advice: { actions: string[]; warnings: string[] };
  reportText: string;
  createdAt: string;
}

/**
 * Profil du joueur connecté (renvoyé uniquement à son propriétaire).
 */
export interface PlayerProfileDto {
  teamName?: string;
  id: string;
  username: string;
  email: string;
  level: number;
  experience: number;
  coachEnabled?: boolean;
  createdAt: string;
  /** Le compte a un mot de passe (sinon : créé via Google). */
  hasPassword: boolean;
  /** Un compte Google est rattaché. */
  googleLinked: boolean;
  /** Chemin de la photo de profil (à passer à `apiClient.resolveUrl`), `null` sans photo. */
  avatarUrl?: string | null;
  /** Sport pratiqué affiché sur le profil, `null` s'il n'est pas renseigné. */
  practicedSport?: PracticedSport | null;
  /** Compte public ou privé (public pour un compte créé avant ce réglage). */
  accountVisibility?: AccountVisibility;
  /** Cadre d'avatar équipé (#168) ; `null` ou absent : aucun. */
  equippedFrame?: string | null;
}

/** Privé : hors amis, les autres joueurs ne voient que l'en-tête du profil. */
export type AccountVisibility = "public" | "private";

/** Session ouverte par l'inscription ou la connexion. */
export interface AuthSession {
  /** Jeton de session signé par l'API, à envoyer en `Authorization: Bearer`. */
  token: string;
  player: PlayerProfileDto;
}

export interface RegisterDto {
  email: string;
  password: string;
  username: string;
}

/**
 * Données d'une activité retournée par l'API REST.
 */
export interface ActivityDto {
  pendingSync?: boolean;
  syncRejection?: string;
  id: string;
  playerId: string;
  activityType: SportType;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  distanceMeters: number;
  elevationGainMeters: number;
  coordinates: [longitude: number, latitude: number][];
  recording?: ActivityRecording;
  external?: ExternalActivityRef;
  /** XP créditée par le serveur ; absente tant que la sortie n'est pas envoyée. */
  xpEarned?: number;
  /**
   * Rayon (m) à masquer pour les amis autour du départ et de l'arrivée, enregistré mais
   * pas encore appliqué (#120) ; absent tant que la sortie attend l'envoi.
   */
  privacyRadiusMeters?: number;
  createdAt: string;
}

/** Activité sans tracé ni enregistrement brut, pour les statistiques par période. */
export type ActivitySummaryDto = Omit<ActivityDto, "coordinates" | "recording">;

/** Profil public d'un autre joueur (jamais d'e-mail). */
/** Trophée cité par une notification. */
export interface NotifiedTrophyDto {
  id: string;
  name: string;
}

interface NotificationBaseDto {
  id: string;
  createdAt: string;
  read: boolean;
}

/** « X a commencé à te suivre ». */
export interface FollowNotificationDto extends NotificationBaseDto {
  type: "follow";
  /** Je suis déjà l'auteur en retour. */
  followingBack: boolean;
  actor: {
    id: string;
    username: string;
    level: number;
    avatarUrl?: string | null;
  };
}

/** Événement de jeu : sans auteur, détaillé par `data`. */
export type GameNotificationDto = NotificationBaseDto &
  (
    | {
        type: "raid_started";
        data: { raidId: string; bossName: string; national: boolean };
      }
    | {
        type: "raid_defeated";
        data: { raidId: string; bossName: string; xp: number };
      }
    | {
        type: "quest_completed";
        data: { questId: string; xp: number; trophies: NotifiedTrophyDto[] };
      }
    | { type: "achievement"; data: { trophy: NotifiedTrophyDto } }
    | {
        /** Invitation dans une équipe ; `teamName` : équipe qui invite. */
        type: "team_invitation";
        data: { invitationId: string; teamName: string };
      }
    | {
        /** Duel proposé à mon équipe ; `teamName` : équipe qui défie. */
        type: "duel_received";
        data: { duelId: string; teamName: string };
      }
    | {
        /** Sélection pour un duel ; `teamName` : équipe adverse. */
        type: "duel_selected";
        data: { duelId: string; teamName: string };
      }
    | { type: "duel_closed"; data: { duelId: string } }
    | {
        /** Récompense cosmétique débloquée (#168) ; nom figé à l'envoi. */
        type: "reward_unlocked";
        data: { reward: { id: string; name: string } };
      }
  );

/**
 * Notification reçue : un suivi ou un événement de jeu (défi collectif, défi du jour,
 * trophée, équipe, duel).
 */
export type NotificationDto = FollowNotificationDto | GameNotificationDto;

export interface NotificationInboxDto {
  notifications: NotificationDto[];
  /** Total des non lues (pastille de la cloche), au-delà de la page renvoyée. */
  unreadCount: number;
}

export interface PublicPlayerDto {
  id: string;
  username: string;
  level: number;
  experience: number;
  createdAt: string;
  /** Chemin de la photo de profil, `null` (ou absent) sans photo. */
  avatarUrl?: string | null;
  /** Sport pratiqué, visible de tous ; `null` (ou absent) s'il n'est pas renseigné. */
  practicedSport?: PracticedSport | null;
  accountVisibility?: AccountVisibility;
  /** Cadre d'avatar équipé (#168), dessiné par `PlayerAvatar` ; `null` ou absent : aucun. */
  equippedFrame?: string | null;
}

/** Joueur trouvé par la recherche : on sait si on le suit déjà. */
export interface SearchedPlayerDto extends PublicPlayerDto {
  following: boolean;
}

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

/** Raretés des trophées, de la plus haute à la plus commune. */
export const TROPHY_RARITIES = [
  "legendary",
  "epic",
  "rare",
  "uncommon",
  "common",
] as const;
export type TrophyRarity = (typeof TROPHY_RARITIES)[number];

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

export interface PrivateMessageDto {
  id: string;
  senderId: string;
  text: string;
  createdAt: string;
}

export interface PrivateMessagePageDto {
  messages: PrivateMessageDto[];
  nextCursor: string | null;
}

export type MessagePeerDto = Pick<
  PublicPlayerDto,
  "id" | "username" | "avatarUrl" | "equippedFrame"
>;

export interface MessageThreadDto {
  peer: MessagePeerDto;
  lastMessage: PrivateMessageDto;
  unreadCount: number;
}

export interface MessageInboxDto {
  conversations: MessageThreadDto[];
  nextCursor: string | null;
}

function isMessagePeer(value: unknown): value is MessagePeerDto {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "username" in value &&
    typeof value.username === "string" &&
    (!("avatarUrl" in value) ||
      value.avatarUrl === null ||
      typeof value.avatarUrl === "string") &&
    (!("equippedFrame" in value) ||
      value.equippedFrame === null ||
      typeof value.equippedFrame === "string")
  );
}

function isPublicPlayer(value: unknown): value is PublicPlayerDto {
  return (
    isMessagePeer(value) &&
    "level" in value &&
    typeof value.level === "number" &&
    "experience" in value &&
    typeof value.experience === "number" &&
    "createdAt" in value &&
    typeof value.createdAt === "string" &&
    Number.isFinite(Date.parse(value.createdAt))
  );
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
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

function isPrivateMessage(value: unknown): value is PrivateMessageDto {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "senderId" in value &&
    typeof value.senderId === "string" &&
    "text" in value &&
    typeof value.text === "string" &&
    "createdAt" in value &&
    typeof value.createdAt === "string" &&
    Number.isFinite(Date.parse(value.createdAt))
  );
}

function isNonNegativeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Emplacements de récompense que cette version de l'application sait afficher. */
export const REWARD_SLOTS = ["frame", "banner", "palette", "marker"] as const;
export type RewardSlot = (typeof REWARD_SLOTS)[number];
/** Emplacements enregistrés sur le compte ; la palette reste propre à l'appareil. */
export type EquippableSlot = keyof EquippedRewardsDto;

function isRewardSlot(value: unknown): value is RewardSlot {
  return REWARD_SLOTS.some((slot) => slot === value);
}

/** Récompense cosmétique (#168) avec l'état du joueur. */
export interface RewardDto {
  id: string;
  slot: RewardSlot;
  name: string;
  description: string;
  rarity: TrophyRarity;
  unlocked: boolean;
  progress: number;
  target: number;
  /** Image téléversée de l'événement, pour une bannière d'événement. */
  imageUrl?: string | null;
}

/** Récompenses équipées enregistrées sur le compte. */
export interface EquippedRewardsDto {
  frame: string | null;
  banner: string | null;
}

export interface RewardCollectionDto {
  rewards: RewardDto[];
  equipped: EquippedRewardsDto;
}

function optionalId(value: object, key: EquippableSlot): string | null {
  const id: unknown = key in value ? Reflect.get(value, key) : null;
  return typeof id === "string" ? id : null;
}

/** Choix équipés ; un emplacement absent (API antérieure) vaut « aucun ». */
function toEquippedRewards(value: unknown): EquippedRewardsDto | null {
  if (typeof value !== "object" || value === null) return null;
  return {
    frame: optionalId(value, "frame"),
    banner: optionalId(value, "banner"),
  };
}

/** Récompense complète ; un emplacement inconnu (API plus récente) est écarté. */
function toReward(value: unknown): RewardDto | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value && typeof value.id === "string") ||
    !("slot" in value && isRewardSlot(value.slot)) ||
    !("name" in value && typeof value.name === "string") ||
    !("description" in value && typeof value.description === "string") ||
    !("unlocked" in value && typeof value.unlocked === "boolean") ||
    !("progress" in value && isNonNegativeNumber(value.progress)) ||
    !("target" in value && isNonNegativeNumber(value.target))
  ) {
    return null;
  }
  return {
    id: value.id,
    slot: value.slot,
    name: value.name,
    description: value.description,
    rarity: toTrophyRarity("rarity" in value ? value.rarity : undefined),
    unlocked: value.unlocked,
    progress: value.progress,
    target: value.target,
    ...("imageUrl" in value &&
    (typeof value.imageUrl === "string" || value.imageUrl === null)
      ? { imageUrl: value.imageUrl }
      : {}),
  };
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

function toTrophyRarity(value: unknown): TrophyRarity {
  return TROPHY_RARITIES.find((rarity) => rarity === value) ?? "common";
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

function isMessageThread(value: unknown): value is MessageThreadDto {
  return (
    typeof value === "object" &&
    value !== null &&
    "peer" in value &&
    isMessagePeer(value.peer) &&
    "lastMessage" in value &&
    isPrivateMessage(value.lastMessage) &&
    "unreadCount" in value &&
    isNonNegativeCount(value.unreadCount)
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

/** Sortie d'un ami dans le fil, sans tracé : la carte reste à son propriétaire (#120). */
export interface FriendActivityDto {
  id: string;
  player: PublicPlayerDto;
  activityType: SportType;
  startedAt: string;
  durationSeconds: number;
  distanceMeters: number;
  elevationGainMeters: number;
}

/** Provenance d'une sortie : téléphone, montre connectée ou simulation GPS. */
export type ActivityOrigin = "phone" | "watch" | "simulation";

const ACTIVITY_ORIGINS: readonly ActivityOrigin[] = [
  "phone",
  "watch",
  "simulation",
];

/** Détail d'une sortie d'ami : ni tracé ni enregistrement, seulement la série, sans positions. */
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
    /** Série arrondie par l'API, sans positions ; [] sans GPS. */
    series: ActivitySeries;
  };
}

/** Tableau à valider élément par élément (sans le `any[]` d'`Array.isArray`). */
function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isDateString(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** Longitude et latitude dans leurs bornes. */
function isCoordinate(longitude: unknown, latitude: unknown): boolean {
  return (
    isFiniteNumber(longitude) &&
    isFiniteNumber(latitude) &&
    Math.abs(longitude) <= 180 &&
    Math.abs(latitude) <= 90
  );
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
  return {
    id: value.id,
    player: value.player,
    activityType: value.activityType,
    startedAt: value.startedAt,
    durationSeconds: value.durationSeconds,
    distanceMeters: value.distanceMeters,
    elevationGainMeters: value.elevationGainMeters,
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

/** Même identifiant sans tenir compte de la casse : l'API renvoie les UUID en minuscules. */
function isSameId(received: string, requested: string): boolean {
  return received.toLowerCase() === requested.toLowerCase();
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

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Champ `key` d'une réponse JSON objet ; `undefined` pour toute autre réponse. */
function responseField(body: unknown, key: string): unknown {
  return isJsonObject(body) ? body[key] : undefined;
}

/** Valeur validée, sinon une erreur `message` : une réponse illisible n'est jamais transmise. */
function requireValid<T>(value: T | null, message: string): T {
  if (value === null) throw new Error(message);
  return value;
}

const INVALID_TEAM_RESPONSE = "Réponse d’équipe invalide.";
const INVALID_TEAM_INVITATIONS = "Invitations d’équipe invalides.";
const INVALID_DUEL_RESPONSE = "Réponse de duel invalide.";

/** `{ team }` d'une création ou d'une acceptation : mon équipe, forcément présente. */
async function readTeamResponse(response: Response): Promise<MyTeamDto> {
  const data: unknown = await response.json();
  return requireValid(
    toMyTeam(responseField(data, "team")),
    INVALID_TEAM_RESPONSE,
  );
}

/** `{ duel }` du détail ou d'une écriture ; avec `duelId`, il doit s'agir de ce duel. */
async function readDuelResponse(
  response: Response,
  duelId?: string,
): Promise<DuelDetailDto> {
  const data: unknown = await response.json();
  const duel = toDuelDetail(responseField(data, "duel"));
  if (!duel || (duelId !== undefined && !isSameId(duel.id, duelId))) {
    throw new Error(INVALID_DUEL_RESPONSE);
  }
  return duel;
}

/** Adresse d'un duel, ou d'une de ses sous-ressources (`/answer`, `/selection`…). */
function duelPath(duelId: string, suffix = ""): string {
  return `/api/duels/${encodeURIComponent(duelId)}${suffix}`;
}

/** Ligne du classement de la guilde (moi + les joueurs que je suis). */
export interface LeaderboardEntryDto extends PublicPlayerDto {
  distanceMeters: number;
  activityCount: number;
  /** 1 = premier ; à distance égale, même rang. */
  rank: number;
  isMe: boolean;
}

/**
 * Diagnostic de l'API REST.
 */
export interface HealthCheckResponse {
  status: string;
  service: string;
  timestamp: string;
}

/**
 * Client HTTP pour communiquer avec l'API REST Fastify de Stride Quest.
 * Le jeton de session est fourni par `AuthProvider` via `setAuthToken`.
 */
export const DAILY_QUEST_COMPLETED_EVENT = "stride:daily-quest-completed";

export type DailyQuestOffer = {
  type: DailyQuestGoal["type"];
  difficulty?: "easy" | "medium" | "hard";
  label?: string;
  targetMeters: number;
  rewardXp: number;
};

export type DailyQuestGoal =
  | { type: "distance"; meters: number }
  | { type: "swim"; meters: number }
  | { type: "loop" | "poi"; checkpoints: [number, number][] };

export interface DailyQuestAttempt {
  id: string;
  goal?: DailyQuestGoal;
  difficulty?: DailyQuestOffer["difficulty"];
  difficultyLabel?: string;
  rewardXp?: number;
  xpEarned?: number;
  sport?: SaveActivityDto["activityType"];
  day: string;
  startedAt: number;
  expiresAt: number;
  status: "active" | "completed" | "abandoned";
}

export interface DailyQuestFix {
  coords: [number, number];
  accuracy: number;
  timestamp: number;
}

export interface StravaConnection {
  available: boolean;
  athleteId: string | null;
}

export interface StravaExportStatus {
  state:
    | "not-linked"
    | "ready"
    | "queued"
    | "sending"
    | "processing"
    | "published"
    | "failed"
    | "unknown";
  activityId?: string;
}

/** Délais des demandes RGPD : un réseau mobile bloqué ne doit pas laisser la page en chargement. */
const PRIVACY_READ_TIMEOUT_MS = 10_000;
const PRIVACY_WRITE_TIMEOUT_MS = 15_000;
const PRIVACY_EXPORT_TIMEOUT_MS = 30_000;

function withDeadline(
  signal: AbortSignal | undefined,
  ms: number,
): AbortSignal {
  const deadline = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

export class ApiClient {
  private readonly baseUrl: string;
  private authToken?: string;
  private unauthorizedHandler?: () => void;
  private sessionVersion = 0;

  constructor(baseUrl?: string) {
    this.baseUrl =
      baseUrl ||
      (typeof import.meta !== "undefined" &&
        import.meta.env?.VITE_API_BASE_URL) ||
      "http://localhost:3000";
  }

  /** Adresse complète d'un chemin renvoyé par l'API (ex. photo de profil). */
  resolveUrl(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  async getPrivacyConfiguration(signal?: AbortSignal): Promise<{
    enabled: boolean;
    contact: string | null;
    pilot: boolean;
    webOrigin: string | null;
  }> {
    const response = await fetch(
      this.resolveUrl("/api/privacy/configuration"),
      { signal: withDeadline(signal, PRIVACY_READ_TIMEOUT_MS) },
    );
    if (!response.ok) throw new Error("Impossible de charger ce service.");
    return response.json();
  }

  async getPrivacyRequests(signal?: AbortSignal): Promise<PrivacyRequest[]> {
    const response = await this.authorizedFetch("/api/privacy/requests", {
      signal: withDeadline(signal, PRIVACY_READ_TIMEOUT_MS),
    });
    return response.json();
  }

  async submitPrivacyRequest(
    kind: PrivacyKind,
    detail: string,
  ): Promise<{ status: "created" | "confirmation_pending" }> {
    const response = await this.authorizedFetch("/api/privacy/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, detail }),
      signal: AbortSignal.timeout(PRIVACY_WRITE_TIMEOUT_MS),
    });
    return response.json();
  }

  async confirmPrivacyErasure(token: string): Promise<void> {
    await this.authorizedFetch("/api/privacy/requests/confirmation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(PRIVACY_WRITE_TIMEOUT_MS),
    });
  }

  async addPrivacySupplement(id: string, message: string): Promise<void> {
    await this.authorizedFetch(
      `/api/privacy/requests/${encodeURIComponent(id)}/supplement`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
        signal: AbortSignal.timeout(PRIVACY_WRITE_TIMEOUT_MS),
      },
    );
  }

  async downloadPrivacyExport(id: string): Promise<Blob> {
    const response = await this.authorizedFetch(
      `/api/privacy/requests/${encodeURIComponent(id)}/export`,
      { signal: AbortSignal.timeout(PRIVACY_EXPORT_TIMEOUT_MS) },
    );
    return response.blob();
  }

  /** Remplace ma photo de profil (data URL JPEG/PNG/WebP) ; renvoie son nouveau chemin. */
  async uploadAvatar(dataUrl: string): Promise<string> {
    const res = await this.authorizedFetch("/api/players/me/avatar", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: dataUrl }),
    });
    const data = (await res.json()) as { avatarUrl: string };
    return data.avatarUrl;
  }

  /** Retire ma photo de profil (retour à l'initiale du pseudo). */
  async deleteAvatar(): Promise<void> {
    await this.authorizedFetch("/api/players/me/avatar", { method: "DELETE" });
  }

  async getStravaConnection(signal?: AbortSignal): Promise<StravaConnection> {
    const response = await this.authorizedFetch("/api/strava/connection", {
      signal,
    });
    return response.json();
  }

  async authorizeStrava(): Promise<string> {
    const response = await this.authorizedFetch("/api/strava/authorize", {
      method: "POST",
    });
    const data: { url: string } = await response.json();
    return data.url;
  }

  async disconnectStrava(): Promise<void> {
    await this.authorizedFetch("/api/strava/connection", { method: "DELETE" });
  }

  async downloadActivityGpx(activityId: string): Promise<Blob> {
    const response = await this.authorizedFetch(
      `/api/activities/${encodeURIComponent(activityId)}/gpx`,
      {},
    );
    return response.blob();
  }

  async getStravaExport(
    activityId: string,
    signal?: AbortSignal,
  ): Promise<StravaExportStatus> {
    const response = await this.authorizedFetch(
      `/api/activities/${encodeURIComponent(activityId)}/strava-export`,
      { signal },
    );
    return response.json();
  }

  async sendActivityToStrava(activityId: string): Promise<StravaExportStatus> {
    const response = await this.authorizedFetch(
      `/api/activities/${encodeURIComponent(activityId)}/strava-export`,
      { method: "POST" },
    );
    return response.json();
  }

  /** Définit (ou efface) le jeton envoyé avec chaque requête authentifiée. */
  setAuthToken(token?: string): void {
    this.authToken = token;
    this.sessionVersion += 1;
  }

  get authSessionVersion(): number {
    return this.sessionVersion;
  }

  async listRaids(
    view: "active" | "recent" = "active",
    zones = true,
    region?: string,
  ): Promise<LiveRaid[]> {
    const response = await this.authorizedFetch(
      `/api/raids?view=${view}&zones=${Number(zones)}${region ? `&region=${encodeURIComponent(region)}` : ""}`,
      {},
    );
    return response.json();
  }

  async locateRaidRegion(
    longitude: number,
    latitude: number,
    signal: AbortSignal,
  ): Promise<string | null> {
    const response = await this.authorizedFetch("/api/raids/region", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ longitude, latitude }),
      signal,
    });
    const { regionCode } = (await response.json()) as {
      regionCode: string | null;
    };
    return regionCode;
  }

  async watchRaids(signal: AbortSignal, refresh: () => void): Promise<void> {
    const response = await this.authorizedFetch("/api/raids/events", {
      signal,
    });
    const reader = response.body
      ?.pipeThrough(new TextDecoderStream())
      .getReader();
    if (!reader) return;
    let pending = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        pending += value;
        const messages = pending.split("\n\n");
        pending = messages.pop() ?? "";
        if (messages.some((message) => message === "data: raids")) refresh();
      }
    } finally {
      reader.releaseLock();
    }
  }

  async confirmRaidBatch(batch: RaidBatch): Promise<RaidReceipt> {
    const response = await this.authorizedFetch("/api/raids/batches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
    });
    return response.json();
  }

  async enqueueRaidBatch(batch: RaidBatch): Promise<RaidJobStatus> {
    const response = await this.authorizedFetch("/api/raids/batches/async", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
    });
    return response.json();
  }

  async getRaidBatch(batchId: string): Promise<RaidJobStatus> {
    const response = await this.authorizedFetch(
      `/api/raids/batches/${batchId}`,
      {},
    );
    return response.json();
  }

  /** Appelé quand l'API rejette la session (401) : expirée, révoquée ou compte supprimé. */
  onUnauthorized(handler?: () => void): void {
    this.unauthorizedHandler = handler;
  }

  /**
   * Vérifie la connectivité et la santé du serveur backend.
   */
  async checkHealth(): Promise<HealthCheckResponse> {
    const res = await fetch(`${this.baseUrl}/health`, {
      method: "GET",
    });
    if (!res.ok) {
      throw new Error(`API health check failed with status ${res.status}`);
    }
    return res.json();
  }

  /** Crée un compte e-mail + mot de passe et ouvre une session. */
  register(data: RegisterDto): Promise<AuthSession> {
    return this.authRequest("/api/auth/register", data);
  }

  /** Ouvre une session avec e-mail + mot de passe. */
  login(email: string, password: string): Promise<AuthSession> {
    return this.authRequest("/api/auth/login", { email, password });
  }

  /** Échange l'ID token Auth0 (connexion Google) contre une session Stride Quest. */
  loginWithGoogle(idToken: string): Promise<AuthSession> {
    return this.authRequest("/api/auth/google", { idToken });
  }

  nativeGoogleOptions(): Promise<{ attemptId: string; nonce: string }> {
    return this.authRequest("/api/auth/google/native/options", {});
  }

  async nativeGoogleLinkOptions(): Promise<{
    attemptId: string;
    nonce: string;
  }> {
    const response = await this.authorizedFetch(
      "/api/auth/google/link/options",
      { method: "POST" },
    );
    return response.json();
  }

  async linkGoogle(
    password: string,
    idToken: string,
    attemptId?: string,
  ): Promise<PlayerProfileDto> {
    const response = await this.authorizedFetch("/api/auth/google/link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, idToken, attemptId }),
    });
    return response.json();
  }

  loginWithNativeGoogle(
    attemptId: string,
    idToken: string,
  ): Promise<AuthSession & { created: boolean }> {
    return this.authRequest("/api/auth/google/native", { attemptId, idToken });
  }

  passkeyLoginOptions(): Promise<{ attemptId: string; publicKey: unknown }> {
    return this.authRequest("/api/auth/passkeys/login/options", {});
  }

  loginWithPasskey(
    attemptId: string,
    credential: unknown,
  ): Promise<AuthSession> {
    return this.authRequest("/api/auth/passkeys/login/verify", {
      attemptId,
      credential,
    });
  }

  async listPasskeys(): Promise<{ id: string; createdAt: string }[]> {
    const response = await this.authorizedFetch("/api/players/me/passkeys", {
      method: "GET",
    });
    return response.json();
  }

  async passkeyRegistrationOptions(): Promise<{
    attemptId: string;
    publicKey: unknown;
  }> {
    const response = await this.authorizedFetch(
      "/api/players/me/passkeys/options",
      { method: "POST" },
    );
    return response.json();
  }

  async registerPasskey(attemptId: string, credential: unknown): Promise<void> {
    await this.authorizedFetch("/api/players/me/passkeys/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attemptId, credential }),
    });
  }

  async removePasskey(id: string): Promise<void> {
    await this.authorizedFetch(
      `/api/players/me/passkeys/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  }

  /**
   * Récupère le profil du joueur connecté.
   */
  async getCurrentPlayer(): Promise<PlayerProfileDto> {
    const res = await this.authorizedFetch("/api/players/me", {
      method: "GET",
    });
    return res.json();
  }

  async getAchievements(signal?: AbortSignal): Promise<AchievementCollection> {
    const response = await this.authorizedFetch(
      "/api/players/me/achievements",
      { signal },
    );
    return response.json();
  }

  async getFeaturedAchievements(
    signal?: AbortSignal,
  ): Promise<FeaturedAchievement[]> {
    const response = await this.authorizedFetch(
      "/api/players/me/featured-achievements",
      { method: "GET", signal },
    );
    const data = (await response.json()) as {
      featuredAchievements: FeaturedAchievement[];
    };
    return data.featuredAchievements;
  }

  async updateFeaturedAchievements(
    achievementIds: string[],
  ): Promise<FeaturedAchievement[]> {
    const response = await this.authorizedFetch(
      "/api/players/me/featured-achievements",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ achievementIds }),
      },
    );
    const data = (await response.json()) as {
      featuredAchievements: FeaturedAchievement[];
    };
    return data.featuredAchievements;
  }

  async claimAchievement(id: string): Promise<void> {
    await this.authorizedFetch(
      `/api/players/me/achievements/${encodeURIComponent(id)}/claim`,
      {
        method: "POST",
      },
    );
  }

  /** Catalogue des récompenses avec l'état du joueur et ses choix équipés. */
  async getRewards(signal?: AbortSignal): Promise<RewardCollectionDto> {
    const response = await this.authorizedFetch("/api/rewards", { signal });
    const data: unknown = await response.json();
    const equipped =
      typeof data === "object" && data !== null && "equipped" in data
        ? toEquippedRewards(data.equipped)
        : null;
    if (
      typeof data !== "object" ||
      data === null ||
      !("rewards" in data) ||
      !Array.isArray(data.rewards) ||
      !equipped
    ) {
      throw new Error("Réponse des récompenses invalide.");
    }
    return {
      rewards: data.rewards
        .map(toReward)
        .filter((reward): reward is RewardDto => reward !== null),
      equipped,
    };
  }

  /**
   * Équipe des récompenses débloquées, ou aucune (`null`) pour un emplacement. Le serveur
   * refuse une récompense verrouillée (409) sans rien enregistrer.
   */
  async equipRewards(
    changes: Partial<EquippedRewardsDto>,
  ): Promise<EquippedRewardsDto> {
    const response = await this.authorizedFetch("/api/rewards/equipped", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changes),
    });
    const data: unknown = await response.json();
    const equipped =
      typeof data === "object" && data !== null && "equipped" in data
        ? toEquippedRewards(data.equipped)
        : null;
    if (!equipped) throw new Error("Réponse des récompenses invalide.");
    return equipped;
  }

  async getDailyQuestOffers(
    sport: SaveActivityDto["activityType"],
  ): Promise<DailyQuestOffer[]> {
    const res = await this.authorizedFetch(
      `/api/quests/offers?sport=${sport}`,
      { method: "GET" },
    );
    const { offers } = (await res.json()) as { offers: DailyQuestOffer[] };
    return offers;
  }

  async getDailyQuest(): Promise<DailyQuestAttempt | null> {
    const res = await this.authorizedFetch("/api/quests/today", {
      method: "GET",
    });
    const { quest } = (await res.json()) as { quest: DailyQuestAttempt | null };
    return quest;
  }

  async startDailyQuest(
    goal: DailyQuestGoal,
    seconds: number,
    sport?: SaveActivityDto["activityType"],
    origin?: [number, number],
  ): Promise<DailyQuestAttempt> {
    const res = await this.authorizedFetch("/api/quests/today", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ goal, seconds, sport, origin }),
    });
    const { quest } = (await res.json()) as { quest: DailyQuestAttempt };
    return quest;
  }

  async finishDailyQuest(
    id: string,
    fixes?: DailyQuestFix[],
    day?: string,
  ): Promise<void> {
    const res = await this.authorizedFetch("/api/quests/today", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        fixes
          ? { id, status: "completed", fixes, day }
          : { id, status: "abandoned" },
      ),
    });
    if (fixes) {
      const { quest } = (await res.json()) as { quest: { xpEarned?: number } };
      window.dispatchEvent(
        new CustomEvent(DAILY_QUEST_COMPLETED_EVENT, {
          detail: { id, day, xpEarned: quest.xpEarned },
        }),
      );
    }
  }

  /**
   * Enregistre une activité terminée pour le joueur connecté.
   */
  async saveActivity(data: SaveActivityDto): Promise<ActivitySaveResult> {
    const res = await this.authorizedFetch("/api/activities", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    return res.json();
  }

  /**
   * Récupère la liste des activités récentes du joueur connecté.
   */
  async getPlayerActivities(): Promise<ActivityDto[]> {
    const res = await this.authorizedFetch("/api/activities/me", {
      method: "GET",
    });
    const data = (await res.json()) as { activities?: ActivityDto[] };
    return data.activities || [];
  }

  async getActivity(id: string, signal: AbortSignal) {
    const response = await this.authorizedFetch(
      `/api/activities/${encodeURIComponent(id)}`,
      { method: "GET", signal },
    );
    const data: unknown = await response.json();
    if (!isActivityDetail(data) || data.id !== id)
      throw new Error("Données de sortie invalides.");
    return data;
  }

  /**
   * Enregistre le rayon à masquer pour mes amis autour du départ et de l'arrivée d'une de
   * mes sorties, en vue de leur carte (#120). Renvoie le rayon enregistré par l'API.
   */
  async updateActivityPrivacy(
    activityId: string,
    privacyRadiusMeters: PrivacyRadiusMeters,
  ): Promise<{ privacyRadiusMeters: number }> {
    const response = await this.authorizedFetch(
      `/api/activities/${encodeURIComponent(activityId)}/privacy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ privacyRadiusMeters }),
      },
    );
    const data: unknown = await response.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("privacyRadiusMeters" in data) ||
      !isPrivacyRadius(data.privacyRadiusMeters)
    ) {
      throw new Error("Réglage de masquage invalide.");
    }
    return { privacyRadiusMeters: data.privacyRadiusMeters };
  }

  /**
   * Résumés des activités du joueur connecté commencées dans [from, to[.
   * Les bornes sont calculées par l'appli, dans le fuseau horaire du téléphone.
   */
  async getActivitySummaries(
    from: Date,
    to: Date,
  ): Promise<ActivitySummaryDto[]> {
    const query = new URLSearchParams({
      from: from.toISOString(),
      to: to.toISOString(),
    });
    const res = await this.authorizedFetch(
      `/api/activities/me/summary?${query.toString()}`,
      { method: "GET" },
    );
    const data = (await res.json()) as { activities?: ActivitySummaryDto[] };
    return data.activities || [];
  }

  /**
   * Parcours publiés dont le départ est à moins de `radiusKm` de ma position,
   * dans l'ordre `sort` (du plus proche au plus lointain par défaut). Sans sport,
   * tous les sports enregistrables.
   */
  async getLibraryRoutes(
    params: {
      latitude: number;
      longitude: number;
      radiusKm: RouteRadiusKm;
      sport: SportType | null;
      sort?: RouteSort;
    },
    signal?: AbortSignal,
  ): Promise<NearbyLibraryRouteDto[]> {
    const query = new URLSearchParams({
      lat: String(params.latitude),
      lng: String(params.longitude),
      radiusKm: String(params.radiusKm),
    });
    if (params.sport) query.set("sport", params.sport);
    if (params.sort) query.set("sort", params.sort);
    const res = await this.authorizedFetch(`/api/routes?${query.toString()}`, {
      method: "GET",
      signal,
    });
    const data: unknown = await res.json();
    const routes =
      typeof data === "object" && data !== null && "routes" in data
        ? data.routes
        : null;
    if (!Array.isArray(routes))
      throw new Error("Données de parcours invalides.");
    // Un parcours incomplet est écarté plutôt que de faire échouer toute la liste.
    return routes.filter(isNearbyLibraryRoute);
  }

  /** Fiche d'un parcours publié. */
  async getLibraryRoute(
    id: string,
    signal?: AbortSignal,
  ): Promise<LibraryRouteDto> {
    const res = await this.authorizedFetch(
      `/api/routes/${encodeURIComponent(id)}`,
      { method: "GET", signal },
    );
    const data: unknown = await res.json();
    if (!isLibraryRoute(data) || data.id !== id)
      throw new Error("Données de parcours invalides.");
    return data;
  }

  /**
   * Récupère les paramètres du Maître de Guilde (activation et objectif).
   */
  async getCoachSettings(): Promise<CoachSettingsDto> {
    const res = await this.authorizedFetch("/api/coach/settings", {
      method: "GET",
    });
    return res.json();
  }

  /**
   * Met à jour les paramètres du Maître de Guilde.
   */
  /** Rend le compte public ou privé. */
  async updateAccountVisibility(
    accountVisibility: AccountVisibility,
  ): Promise<PlayerProfileDto> {
    const res = await this.authorizedFetch("/api/players/me/visibility", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountVisibility }),
    });
    return res.json();
  }

  /** Change le sport pratiqué affiché sur le profil (`null` l'efface). */
  async updatePracticedSport(
    practicedSport: PracticedSport | null,
  ): Promise<PlayerProfileDto> {
    const res = await this.authorizedFetch("/api/players/me/practiced-sport", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ practicedSport }),
    });
    return res.json();
  }

  async updateCoachSettings(
    settings: Partial<CoachSettingsDto>,
  ): Promise<CoachSettingsDto> {
    const res = await this.authorizedFetch("/api/coach/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
    return res.json();
  }

  /**
   * Récupère le bilan hebdomadaire actuel généré par le Maître de Guilde.
   */
  async getCoachWeeklyReport(): Promise<{
    report: CoachWeeklyReportDto | null;
    enabled: boolean;
  }> {
    const res = await this.authorizedFetch("/api/coach/weekly-report", {
      method: "GET",
    });
    return res.json();
  }

  /**
   * Joueurs inscrits (sauf moi) dont le pseudo contient `query` ; tous si vide.
   * L'API en renvoie 20 par défaut, 50 au plus.
   */
  async searchPlayers(
    query = "",
    limit?: number,
  ): Promise<SearchedPlayerDto[]> {
    const params = new URLSearchParams({ q: query.trim() });
    if (limit !== undefined) params.set("limit", String(limit));
    const res = await this.authorizedFetch(`/api/players?${params}`, {
      method: "GET",
    });
    const data = (await res.json()) as { players?: SearchedPlayerDto[] };
    return data.players || [];
  }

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

  /**
   * Détail d'une sortie d'un joueur dont je peux voir les activités, avec une série sans
   * aucune position (#120). L'API répond 404 dans tous les autres cas.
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

  async getPrivateMessages(
    playerId: string,
    before?: string,
    signal?: AbortSignal,
  ): Promise<PrivateMessagePageDto> {
    const query = before ? `?${new URLSearchParams({ before })}` : "";
    const response = await this.authorizedFetch(
      `/api/friends/${encodeURIComponent(playerId)}/messages${query}`,
      { method: "GET", signal },
    );
    const data: unknown = await response.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("messages" in data) ||
      !Array.isArray(data.messages) ||
      !data.messages.every(isPrivateMessage) ||
      !("nextCursor" in data) ||
      (data.nextCursor !== null && typeof data.nextCursor !== "string")
    ) {
      throw new Error("Historique de conversation invalide.");
    }
    return { messages: data.messages, nextCursor: data.nextCursor };
  }

  async getMessageInbox(
    before?: string,
    signal?: AbortSignal,
  ): Promise<MessageInboxDto> {
    const query = before ? `?${new URLSearchParams({ before })}` : "";
    const response = await this.authorizedFetch(`/api/messages/inbox${query}`, {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("conversations" in data) ||
      !Array.isArray(data.conversations) ||
      !data.conversations.every(isMessageThread) ||
      !("nextCursor" in data) ||
      (data.nextCursor !== null && typeof data.nextCursor !== "string")
    ) {
      throw new Error("Boîte de réception invalide.");
    }
    return { conversations: data.conversations, nextCursor: data.nextCursor };
  }

  async getUnreadMessageCount(signal?: AbortSignal): Promise<number> {
    const response = await this.authorizedFetch("/api/messages/unread-count", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("unreadCount" in data) ||
      !isNonNegativeCount(data.unreadCount)
    ) {
      throw new Error("Compteur de messages invalide.");
    }
    return data.unreadCount;
  }

  async markPrivateMessagesRead(
    playerId: string,
    through: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(
      `/api/friends/${encodeURIComponent(playerId)}/messages/read-state`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ through }),
        signal,
      },
    );
  }

  async sendPrivateMessage(
    playerId: string,
    message: { clientMessageId: string; text: string },
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(
      `/api/friends/${encodeURIComponent(playerId)}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(message),
        signal,
      },
    );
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

  /** Classement par distance entre moi et mes amis, sorties commencées dans [from, to[. */
  async getFriendsLeaderboard(
    from: Date,
    to: Date,
  ): Promise<LeaderboardEntryDto[]> {
    const params = new URLSearchParams({
      from: from.toISOString(),
      to: to.toISOString(),
    });
    const res = await this.authorizedFetch(
      `/api/friends/leaderboard?${params}`,
      { method: "GET" },
    );
    const data = (await res.json()) as { leaderboard?: LeaderboardEntryDto[] };
    return data.leaderboard || [];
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

  /** Mes notifications (la plus récente en premier) et le total des non lues. */
  async getNotifications(limit?: number): Promise<NotificationInboxDto> {
    const query = limit === undefined ? "" : `?limit=${limit}`;
    const res = await this.authorizedFetch(`/api/notifications${query}`, {
      method: "GET",
    });
    const data = (await res.json()) as Partial<NotificationInboxDto>;
    return {
      notifications: data.notifications ?? [],
      unreadCount: data.unreadCount ?? 0,
    };
  }

  /**
   * Marque mes notifications lues (ou non lues) ; toutes si `ids` est absent.
   * Renvoie le nouveau total de non lues.
   */
  async setNotificationsRead(
    ids: string[] | undefined,
    read: boolean,
  ): Promise<number> {
    const res = await this.authorizedFetch("/api/notifications/read-state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ids === undefined ? { read } : { ids, read }),
    });
    const data = (await res.json()) as { unreadCount?: number };
    return data.unreadCount ?? 0;
  }

  async pushPreferences(
    changes?: Partial<import("./androidPush").PushPreferences>,
  ): Promise<import("./androidPush").PushPreferences> {
    const res = await this.authorizedFetch(
      "/api/push/preferences",
      changes
        ? {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(changes),
          }
        : {},
    );
    return res.json();
  }

  async associatePush(
    installationId: string,
    input: {
      token: string;
      secret: string;
      channels: import("./androidPush").PushCategory[];
      bindingId: string | null;
      nextBindingId: string;
    },
    signal?: AbortSignal,
  ): Promise<{ bindingId: string }> {
    const deadline = AbortSignal.timeout(10_000);
    const res = await this.authorizedFetch(
      `/api/push/installations/${encodeURIComponent(installationId)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      },
    );
    return res.json();
  }

  async revokePush(
    installationId: string,
    secret: string,
    bindingId: string,
    replacementId: string,
  ): Promise<void> {
    const res = await fetch(
      `${this.baseUrl}/api/push/installations/${encodeURIComponent(installationId)}/revoke`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret, bindingId, replacementId }),
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!res.ok) throw await this.toError(res);
  }

  async pushTarget(eventId: string, signal: AbortSignal): Promise<unknown> {
    const res = await this.authorizedFetch(
      `/api/push/events/${encodeURIComponent(eventId)}/target`,
      { signal },
    );
    return res.json();
  }

  /*
   * Équipes et duels (#150), d'après le contrat de docs/api-reference.md. Un refus est une
   * `ApiError` (statut, code, message en français) : `teamErrorMessage` (teamErrors.ts) le
   * rend affichable, `429` compris. Les requêtes sans corps n'envoient pas de Content-Type.
   */

  /** Mon équipe, ou `null` si je n'en ai pas. */
  async getMyTeam(signal?: AbortSignal): Promise<MyTeamDto | null> {
    const response = await this.authorizedFetch("/api/teams/me", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    const team = responseField(data, "team");
    return team === null
      ? null
      : requireValid(toMyTeam(team), INVALID_TEAM_RESPONSE);
  }

  /** Profil public d'une équipe, sans données individuelles de ses membres. */
  async getTeamProfile(
    teamId: string,
    signal?: AbortSignal,
  ): Promise<TeamProfileDto> {
    const response = await this.authorizedFetch(
      `/api/teams/${encodeURIComponent(teamId)}`,
      { method: "GET", signal },
    );
    const data: unknown = await response.json();
    return requireValid(
      toTeamProfile(responseField(data, "team")),
      "Profil d’équipe invalide.",
    );
  }

  /** Télécharge les octets d'une photo d'équipe avec le jeton Bearer. */
  async fetchTeamAvatar(
    teamId: string,
    avatarUrl: string,
    signal?: AbortSignal,
  ): Promise<Blob> {
    const prefix = `/api/teams/${encodeURIComponent(teamId)}/avatar?v=`;
    const version = avatarUrl.startsWith(prefix)
      ? avatarUrl.slice(prefix.length)
      : "";
    if (!/^\d+$/.test(version)) {
      throw new Error("URL de photo d’équipe invalide.");
    }
    const response = await this.authorizedFetch(`${prefix}${version}`, {
      method: "GET",
      signal,
    });
    return response.blob();
  }

  /** Capitaine : modifie le nom de mon équipe ; l'API renvoie ses dates d'éligibilité. */
  async renameMyTeam(name: string): Promise<MyTeamDto> {
    const response = await this.authorizedFetch("/api/teams/me/name", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    return readTeamResponse(response);
  }

  /** Capitaine : remplace la photo de mon équipe à partir d'une data URL préparée. */
  async uploadTeamAvatar(dataUrl: string): Promise<MyTeamDto> {
    const response = await this.authorizedFetch("/api/teams/me/avatar", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: dataUrl }),
    });
    return readTeamResponse(response);
  }

  /** Capitaine : retire la photo d'équipe (retour à l'avatar à initiales). */
  async deleteTeamAvatar(): Promise<MyTeamDto> {
    const response = await this.authorizedFetch("/api/teams/me/avatar", {
      method: "DELETE",
    });
    return readTeamResponse(response);
  }

  /** Crée une équipe dont je deviens capitaine ; son sport compte dès cette semaine. */
  async createTeam(team: NewTeamDto): Promise<MyTeamDto> {
    const response = await this.authorizedFetch("/api/teams", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: team.name, sport: team.sport }),
    });
    return readTeamResponse(response);
  }

  /** Classement hebdomadaire de mon équipe : semaine UTC, sport de la semaine. */
  async getTeamLeaderboard(signal?: AbortSignal): Promise<TeamLeaderboardDto> {
    const response = await this.authorizedFetch("/api/teams/me/leaderboard", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toTeamLeaderboard(data),
      "Classement hebdomadaire invalide.",
    );
  }

  /** Capitaine : programme le sport de l'équipe à partir du lundi suivant (UTC). */
  async scheduleTeamSport(sport: SportType): Promise<TeamSportScheduleDto> {
    const response = await this.authorizedFetch("/api/teams/me/sport", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sport }),
    });
    const data: unknown = await response.json();
    return requireValid(
      toTeamSportSchedule(responseField(data, "sport")),
      "Sport de l’équipe invalide.",
    );
  }

  /** Capitaine : invitations en attente de mon équipe, la plus récente en premier. */
  async getSentTeamInvitations(
    signal?: AbortSignal,
  ): Promise<SentTeamInvitationDto[]> {
    const response = await this.authorizedFetch("/api/teams/me/invitations", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toValidList(responseField(data, "invitations"), toSentTeamInvitation),
      INVALID_TEAM_INVITATIONS,
    );
  }

  /** Capitaine : invite un joueur dans mon équipe. */
  async inviteToTeam(playerId: string): Promise<SentTeamInvitationDto> {
    const response = await this.authorizedFetch("/api/teams/me/invitations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playerId }),
    });
    const data: unknown = await response.json();
    return requireValid(
      toSentTeamInvitation(responseField(data, "invitation")),
      "Invitation d’équipe invalide.",
    );
  }

  /** Capitaine : annule une invitation en attente de mon équipe. */
  async cancelTeamInvitation(invitationId: string): Promise<void> {
    await this.authorizedFetch(
      `/api/teams/me/invitations/${encodeURIComponent(invitationId)}`,
      { method: "DELETE" },
    );
  }

  /** Invitations reçues en attente : elles font foi, que la notification soit arrivée ou non. */
  async getReceivedTeamInvitations(
    signal?: AbortSignal,
  ): Promise<ReceivedTeamInvitationDto[]> {
    const response = await this.authorizedFetch("/api/teams/invitations", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toValidList(responseField(data, "invitations"), toReceivedTeamInvitation),
      INVALID_TEAM_INVITATIONS,
    );
  }

  /** Rejoint l'équipe qui m'invite ; mes autres invitations en attente sont annulées. */
  async acceptTeamInvitation(invitationId: string): Promise<MyTeamDto> {
    const response = await this.authorizedFetch(
      `/api/teams/invitations/${encodeURIComponent(invitationId)}/accept`,
      { method: "POST" },
    );
    return readTeamResponse(response);
  }

  /** Refuse une invitation reçue. */
  async declineTeamInvitation(invitationId: string): Promise<void> {
    await this.authorizedFetch(
      `/api/teams/invitations/${encodeURIComponent(invitationId)}/decline`,
      { method: "POST" },
    );
  }

  /** Capitaine : transmet mon rôle à un membre, et je deviens membre. */
  async transferTeamCaptaincy(playerId: string): Promise<void> {
    await this.authorizedFetch("/api/teams/me/captain", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playerId }),
    });
  }

  /** Capitaine : retire un membre, qui perd sa sélection dans les duels pas encore commencés. */
  async removeTeamMember(playerId: string): Promise<void> {
    await this.authorizedFetch(
      `/api/teams/me/members/${encodeURIComponent(playerId)}`,
      { method: "DELETE" },
    );
  }

  /**
   * Quitte mon équipe. Le rôle d'un capitaine passe au membre le plus ancien ; au départ du
   * dernier membre, l'équipe est fermée.
   */
  async leaveTeam(): Promise<void> {
    await this.authorizedFetch("/api/teams/me/membership", {
      method: "DELETE",
    });
  }

  /** Équipes adverses dont le nom contient `search` (2 à 40 caractères), 10 au plus. */
  async searchTeams(
    search: string,
    signal?: AbortSignal,
    sort: "name" | "members" = "name",
    page = 1,
  ): Promise<{ teams: TeamSummaryDto[]; hasMore: boolean }> {
    const query = new URLSearchParams();
    if (search.trim()) query.set("search", search.trim());
    if (sort !== "name") query.set("sort", sort);
    if (page !== 1) query.set("page", String(page));
    const suffix = query.size ? `?${query}` : "";
    const response = await this.authorizedFetch(`/api/teams${suffix}`, {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return {
      teams: requireValid(
        toValidList(responseField(data, "teams"), toTeamSummary),
        "Recherche d’équipes invalide.",
      ),
      hasMore: responseField(data, "hasMore") === true,
    };
  }

  /** Duels de mon équipe et ceux où je participe : les ouverts, puis les terminés. */
  async getDuels(signal?: AbortSignal): Promise<DuelDto[]> {
    const response = await this.authorizedFetch("/api/duels", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toValidList(responseField(data, "duels"), toDuel),
      "Liste des duels invalide.",
    );
  }

  /** Capitaine : propose un duel à une autre équipe, dont le capitaine a 48 h pour répondre. */
  async proposeDuel(proposal: DuelProposalDto): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch("/api/duels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        opponentTeamId: proposal.opponentTeamId,
        sport: proposal.sport,
        participantCount: proposal.participantCount,
      }),
    });
    return readDuelResponse(response);
  }

  /** Détail d'un duel, avec ma sélection ; un duel échu est d'abord réglé par l'API. */
  async getDuel(duelId: string, signal?: AbortSignal): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(duelPath(duelId), {
      method: "GET",
      signal,
    });
    return readDuelResponse(response, duelId);
  }

  /** Capitaine défié : accepte (préparation) ou refuse le duel proposé. */
  async answerDuel(duelId: string, accept: boolean): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(duelPath(duelId, "/answer"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accept }),
    });
    return readDuelResponse(response, duelId);
  }

  /**
   * Capitaine : remplace la sélection complète de mon côté (le mien compris s'il participe).
   * Un joueur retiré perd sa confirmation ; une sélection ne démarre jamais le duel.
   */
  async selectDuelParticipants(
    duelId: string,
    playerIds: string[],
  ): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(
      duelPath(duelId, "/selection"),
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerIds }),
      },
    );
    return readDuelResponse(response, duelId);
  }

  /** Confirme ma propre participation ; la dernière confirmation attendue démarre le duel. */
  async confirmDuelParticipation(duelId: string): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(
      duelPath(duelId, "/confirmation"),
      { method: "PUT" },
    );
    return readDuelResponse(response, duelId);
  }

  /** Retire ma confirmation avant le départ ; sans effet si je n'avais pas confirmé. */
  async withdrawDuelConfirmation(duelId: string): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(
      duelPath(duelId, "/confirmation"),
      { method: "DELETE" },
    );
    return readDuelResponse(response, duelId);
  }

  /** Capitaine de l'une des deux équipes : annule le duel avant son départ. */
  async cancelDuel(duelId: string): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(duelPath(duelId), {
      method: "DELETE",
    });
    return readDuelResponse(response, duelId);
  }

  private async authRequest<T = AuthSession>(
    path: string,
    body: unknown,
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await this.toError(res);
    return res.json();
  }

  private async authorizedFetch(
    path: string,
    init: RequestInit & { headers?: Record<string, string> },
  ): Promise<Response> {
    const headers: Record<string, string> = { ...init.headers };
    const token = this.authToken;
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    if (res.ok) return res;

    if (res.status === 401 && this.authToken === token)
      this.unauthorizedHandler?.();
    throw await this.toError(res);
  }

  private async toError(res: Response): Promise<ApiError> {
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      activityId?: string;
      code?: string;
      field?: unknown;
      availableAt?: unknown;
    } | null;
    if (res.status === 409 && typeof body?.activityId === "string") {
      return new ActivityAlreadyImportedError(body.activityId);
    }
    return new ApiError(
      (typeof body?.error === "string" && body.error) ||
        `Erreur du serveur (${res.status})`,
      res.status,
      typeof body?.code === "string" ? body.code : undefined,
      res.status === 409 &&
        body?.code === "TEAM_PROFILE_COOLDOWN" &&
        (body.field === "name" || body.field === "avatar") &&
        typeof body.availableAt === "string" &&
        Number.isFinite(Date.parse(body.availableAt))
        ? { field: body.field, availableAt: body.availableAt }
        : undefined,
    );
  }
}

export const apiClient = new ApiClient();
