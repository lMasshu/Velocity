import type { ActivityType } from '../entities/activity.js';
import type { ReportReason } from './moderationRepository.js';
import type { RaidBossImage, StoredRaidBossImage } from '../services/raidBossImage.js';

export type { ReportReason };

export const ADMIN_RANGES = ['7d', '30d', '90d'] as const;
export type AdminRange = (typeof ADMIN_RANGES)[number];

export const REPORT_STATUSES = ['open', 'reviewed', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const ACCOUNT_STATUSES = ['active', 'suspended', 'banned'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const RAID_STATUSES = ['active', 'completed', 'expired'] as const;
export type AdminRaidStatus = (typeof RAID_STATUSES)[number];

export interface AdminRaidItem {
  id: string;
  name: string;
  status: AdminRaidStatus;
  maxHealth: number;
  currentHealth: number;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  hasTerritory: boolean;
  elevationMultiplier: number;
  runWeight: number;
  bikeWeight: number;
  swimWeight: number;
  opensAt: string;
  expiresAt: string | null;
  finishedAt: string | null;
  participants: number;
  totalDamage: number;
  imageUrl: string | null;
  createdAt: string;
}

export interface CreateAdminRaidInput {
  name: string;
  maxHealth: number;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  elevationMultiplier: number;
  runWeight: number;
  bikeWeight: number;
  swimWeight: number;
  opensAt?: string;
  expiresAt?: string | null;
  bossImage?: RaidBossImage | null;
}

export interface UpdateAdminRaidInput {
  name?: string;
  maxHealth?: number;
  currentHealth?: number;
  latitude?: number;
  longitude?: number;
  radiusMeters?: number;
  elevationMultiplier?: number;
  runWeight?: number;
  bikeWeight?: number;
  swimWeight?: number;
  opensAt?: string;
  expiresAt?: string | null;
  status?: AdminRaidStatus;
}

/** Cibles du journal d'audit : même liste que la contrainte de `admin_audit_logs.target_type`. */
export type AdminAuditTargetType = 'player' | 'report' | 'activity' | 'raid' | 'route';

/** Parcours publié par un joueur (#203), vu par l'administration pour le retirer. */
export interface AdminLibraryRouteItem {
  id: string;
  name: string;
  activityType: ActivityType;
  distanceMeters: number;
  elevationGainMeters: number;
  medianDurationSeconds: number;
  isLoop: boolean;
  playerCount: number;
  completionCount: number;
  publishedAt: string;
  /** Faux quand il reste moins de 200 m visibles avec le rayon actuel de l'auteur. */
  shown: boolean;
  /**
   * `restricted` : compte banni, ou suspendu sans fin ou jusqu'à une date future
   * (`activeAccountRestriction`) ; le parcours est alors caché aux joueurs.
   */
  publisher: { id: string; username: string; accountStatus: AccountStatus; restricted: boolean };
}

/** Parcours communautaire (3+ joueurs distincts), consultable par l'administration. */
export interface AdminCommunityRouteItem {
  id: string;
  name: string | null;
  activityType: ActivityType;
  distanceMeters: number;
  elevationGainMeters: number;
  medianDurationSeconds: number;
  isLoop: boolean;
  playerCount: number;
  completionCount: number;
  createdAt: string;
  shown: boolean;
}

/** Fiche détaillée d'un parcours partagé (publié ou communautaire), tracé public uniquement. */
export interface AdminLibraryRouteDetail {
  id: string;
  kind: 'published' | 'community';
  name: string | null;
  activityType: ActivityType;
  distanceMeters: number;
  elevationGainMeters: number;
  medianDurationSeconds: number;
  isLoop: boolean;
  playerCount: number;
  completionCount: number;
  completions30d: number;
  createdAt: string;
  publishedAt: string | null;
  shown: boolean;
  publicMaskMeters: number | null;
  publishMaskMeters: number | null;
  publicStart: { lat: number; lng: number } | null;
  /** Segments du tracé public simplifié ([lng, lat]), jamais le tracé brut non masqué. */
  publicTrackSegments: Array<Array<[number, number]>>;
  publisher: {
    id: string;
    username: string;
    accountStatus: AccountStatus;
    restricted: boolean;
    publishedRoutesCount: number;
  } | null;
}

export interface AdminAuditLogItem {
  id: string;
  adminId: string;
  adminUsername: string;
  action: string;
  targetType: AdminAuditTargetType;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface NewActivityRejection {
  playerId: string;
  activityType: ActivityType;
  distanceMeters: number;
  durationSeconds: number;
  speedKmh: number | null;
  reason: string;
}

/** Port étroit injecté dans ActivityService pour journaliser les refus AntiCheat sans coupler le domaine. */
export interface IActivityRejectionLogger {
  recordActivityRejection(rejection: NewActivityRejection): Promise<void>;
}

export interface AdminOverviewStats {
  range: AdminRange;
  kpis: {
    totalPlayers: number;
    newPlayersInRange: number;
    dau: number;
    wau: number;
    mau: number;
    activitiesInRange: number;
    distanceKmInRange: number;
    durationHoursInRange: number;
    elevationMetersInRange: number;
    xpEarnedInRange: number;
    openReports: number;
    simulatedActivitiesInRange: number;
  };
  authBreakdown: {
    passwordOnly: number;
    googleOnly: number;
    both: number;
    privateAccounts: number;
    coachEnabled: number;
    passkeyAccounts: number;
  };
  dailySeries: Array<{
    day: string;
    newPlayers: number;
    activities: number;
    distanceKm: number;
    xpEarned: number;
  }>;
  sportsBreakdown: Array<{
    sport: string;
    activities: number;
    distanceKm: number;
  }>;
  sourcesBreakdown: Array<{
    source: string;
    activities: number;
  }>;
  social: {
    followsInRange: number;
    messagesInRange: number;
    blocksTotal: number;
    coachReportsInRange: number;
    groupMessagesInRange: number;
  };
  teamsAndDuels: {
    activeTeams: number;
    teamMembers: number;
    activeDuels: number;
    closedDuelsInRange: number;
  };
  routeLibrary: {
    communityRoutes: number;
    publishedRoutes: number;
    importedRoutes: number;
    completionsInRange: number;
  };
}

export interface AdminRpgStats {
  levelDistribution: Array<{ bucket: string; players: number }>;
  dailyQuests: {
    attempts7d: number;
    uniquePlayers7d: number;
    completed7d: number;
  };
  raids: Array<{
    id: string;
    name: string;
    status: string;
    currentHealth: number;
    maxHealth: number;
    participants: number;
    totalDamage: number;
    expiresAt: string | null;
  }>;
  topAchievements: Array<{
    achievementId: string;
    claims: number;
    totalXp: number;
  }>;
}

export interface RecentActivityRejection {
  id: string;
  playerId: string;
  username: string;
  activityType: string;
  distanceMeters: number;
  durationSeconds: number;
  speedKmh: number | null;
  reason: string;
  createdAt: string;
}

export interface AdminHealthStats {
  checkedAt: string;
  database: { ok: boolean; latencyMs: number };
  raidJobs: {
    pending: number;
    failed: number;
    lastErrors: Array<{ id: string; failedAttempts: number; lastError: string; receivedAt: string }>;
  };
  strava: {
    connectedPlayers: number;
    exportsByState: Record<string, number>;
  };
  activityRejections: {
    last24h: number;
    last7d: number;
    recent: RecentActivityRejection[];
  };
  androidPush: {
    activeInstallations: number;
    pendingDeliveries: number;
    retriedDeliveries: number;
  };
}

export interface AdminReportItem {
  id: string;
  reason: ReportReason;
  message: string | null;
  status: ReportStatus;
  createdAt: string;
  reporter: { id: string; username: string };
  reported: {
    id: string;
    username: string;
    level: number;
    accountStatus: AccountStatus;
    openReportsCount: number;
    blocksReceivedCount: number;
  };
}

export interface AdminAccountItem {
  id: string;
  username: string;
  email: string;
  role: 'player' | 'admin';
  accountStatus: AccountStatus;
  accountVisibility: 'public' | 'private';
  level: number;
  experience: number;
  practicedSport: string | null;
  activitiesCount: number;
  openReportsCount: number;
  blocksReceivedCount: number;
  warningsCount: number;
  suspendedUntil: string | null;
  moderationNote: string | null;
  createdAt: string;
}

export type AccountModerationInput =
  | { action: 'warn'; reason: string }
  | { action: 'suspend'; reason: string; durationHours: number }
  | { action: 'ban'; reason: string }
  | { action: 'reactivate'; reason?: string };

export type AccountModerationResult =
  | { outcome: 'ok'; account: AdminAccountItem }
  | { outcome: 'not_found' }
  | { outcome: 'self_forbidden' }
  | { outcome: 'admin_protected' };

export interface SuspectActivitySignal {
  activityId: string;
  playerId: string;
  username: string;
  level?: number;
  accountStatus?: string;
  activityType: string;
  distanceMeters: number;
  durationSeconds: number;
  speedKmh: number;
  startedAt: string;
  externalSource: string | null;
}

export interface RejectionBurstSignal {
  playerId: string;
  username: string;
  level: number;
  accountStatus: string;
  rejectionsLast7d: number;
  lastReason: string;
}

export interface SuspectPlayerSignal {
  playerId: string;
  username: string;
  level: number;
  accountStatus: string;
  flags: string[];
  severity: 'high' | 'medium';
  xpLast24h: number;
  rejectionsLast7d: number;
  cheatingReports: number;
  blocksReceived: number;
  suspiciousActivities: SuspectActivitySignal[];
}

export interface SuspectCandidates {
  speedAnomalies: SuspectActivitySignal[];
  rejectionBursts: RejectionBurstSignal[];
  xpSpikes: Array<{
    playerId: string;
    username: string;
    level: number;
    accountStatus: string;
    xpLast24h: number;
  }>;
  flaggedAccounts: Array<{
    playerId: string;
    username: string;
    level: number;
    accountStatus: string;
    cheatingReports: number;
    blocksReceived: number;
  }>;
}

export interface AdminRepository extends IActivityRejectionLogger {
  isAdmin(playerId: string): Promise<boolean>;
  getOverviewStats(range: AdminRange): Promise<AdminOverviewStats>;
  getRpgStats(): Promise<AdminRpgStats>;
  getHealthStats(): Promise<AdminHealthStats>;
  listReports(filters: { status?: ReportStatus; reason?: ReportReason; limit: number }): Promise<AdminReportItem[]>;
  updateReportStatus(reportId: string, status: ReportStatus, adminId: string, note?: string): Promise<boolean>;
  listAccounts(filters: { q?: string; status?: AccountStatus; limit: number }): Promise<AdminAccountItem[]>;
  moderateAccount(
    playerId: string,
    input: AccountModerationInput,
    adminId: string,
  ): Promise<AccountModerationResult>;
  listSuspectCandidates(): Promise<SuspectCandidates>;
  listRaids(limit: number): Promise<AdminRaidItem[]>;
  createRaid(input: CreateAdminRaidInput, adminId: string): Promise<AdminRaidItem>;
  updateRaid(raidId: string, input: UpdateAdminRaidInput, adminId: string): Promise<AdminRaidItem | null>;
  saveRaidBossImage(raidId: string, image: RaidBossImage, adminId: string): Promise<Date | null>;
  removeRaidBossImage(raidId: string, adminId: string): Promise<boolean>;
  findRaidBossImage(raidId: string): Promise<StoredRaidBossImage | null>;
  listRaidCycles?(): Promise<Array<{ code: string; name: string; maxHealth: number; rewardXp: number }>>;
  updateRaidCycle?(code: string, maxHealth: number, rewardXp: number, image?: RaidBossImage): Promise<boolean>;
  listAuditLogs(limit: number): Promise<AdminAuditLogItem[]>;
  /** Parcours publiés par des joueurs, les plus récents d'abord. */
  listPublishedRoutes(limit: number): Promise<AdminLibraryRouteItem[]>;
  /** Parcours communautaires (3+ joueurs), les plus parcourus d'abord. */
  listCommunityRoutes(limit: number): Promise<AdminCommunityRouteItem[]>;
  /** Détail complet d'un parcours publié ou communautaire (tracé public uniquement). */
  getLibraryRouteDetail(routeId: string): Promise<AdminLibraryRouteDetail | null>;
  /** Retire un parcours publié et l'inscrit au journal ; faux s'il n'existe pas. */
  removePublishedRoute(routeId: string, adminId: string): Promise<boolean>;
}
