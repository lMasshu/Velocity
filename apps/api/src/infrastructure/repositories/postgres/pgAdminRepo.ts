import type { Pool } from 'pg';
import type {
  AccountModerationInput,
  AccountModerationResult,
  AccountStatus,
  AdminAccountItem,
  AdminAuditLogItem,
  AdminCommunityRouteItem,
  AdminHealthStats,
  AdminLibraryRouteDetail,
  AdminLibraryRouteItem,
  AdminOverviewStats,
  AdminRaidItem,
  AdminRange,
  AdminReportItem,
  AdminRepository,
  AdminRpgStats,
  CreateAdminRaidInput,
  NewActivityRejection,
  ReportReason,
  ReportStatus,
  SuspectCandidates,
  UpdateAdminRaidInput,
} from '../../../core/ports/adminRepository.js';
import type { RaidBossImage, StoredRaidBossImage } from '../../../core/services/raidBossImage.js';
import * as access from './admin/access.js';
import * as accounts from './admin/accounts.js';
import * as dashboardStats from './admin/dashboardStats.js';
import * as healthStats from './admin/healthStats.js';
import * as libraryRoutes from './admin/libraryRoutes.js';
import * as raidBossImages from './admin/raidBossImages.js';
import * as raids from './admin/raids.js';
import * as reports from './admin/reports.js';
import * as suspects from './admin/suspects.js';

// Façade du port AdminRepository : chaque méthode délègue au module du domaine
// concerné dans ./admin/ (accès et audit, statistiques, santé, signalements,
// comptes, activités suspectes, défis collectifs, images de boss, parcours publiés).
export class PgAdminRepository implements AdminRepository {
  constructor(private readonly pool: Pool) {}

  isAdmin(playerId: string): Promise<boolean> {
    return access.isAdmin(this.pool, playerId);
  }

  recordActivityRejection(rejection: NewActivityRejection): Promise<void> {
    return suspects.recordActivityRejection(this.pool, rejection);
  }

  getOverviewStats(range: AdminRange): Promise<AdminOverviewStats> {
    return dashboardStats.getOverviewStats(this.pool, range);
  }

  getRpgStats(): Promise<AdminRpgStats> {
    return dashboardStats.getRpgStats(this.pool);
  }

  getHealthStats(): Promise<AdminHealthStats> {
    return healthStats.getHealthStats(this.pool);
  }

  listReports(filters: {
    status?: ReportStatus;
    reason?: ReportReason;
    limit: number;
  }): Promise<AdminReportItem[]> {
    return reports.listReports(this.pool, filters);
  }

  updateReportStatus(
    reportId: string,
    status: ReportStatus,
    adminId: string,
    note?: string,
  ): Promise<boolean> {
    return reports.updateReportStatus(this.pool, reportId, status, adminId, note);
  }

  listAccounts(filters: {
    q?: string;
    status?: AccountStatus;
    limit: number;
  }): Promise<AdminAccountItem[]> {
    return accounts.listAccounts(this.pool, filters);
  }

  moderateAccount(
    playerId: string,
    input: AccountModerationInput,
    adminId: string,
  ): Promise<AccountModerationResult> {
    return accounts.moderateAccount(this.pool, playerId, input, adminId);
  }

  listSuspectCandidates(): Promise<SuspectCandidates> {
    return suspects.listSuspectCandidates(this.pool);
  }

  listRaidCycles() {
    return raids.listRaidCycles(this.pool);
  }

  updateRaidCycle(code: string, maxHealth: number, rewardXp: number, image?: RaidBossImage) {
    return raids.updateRaidCycle(this.pool, code, maxHealth, rewardXp, image);
  }

  listRaids(limit: number): Promise<AdminRaidItem[]> {
    return raids.listRaids(this.pool, limit);
  }

  createRaid(input: CreateAdminRaidInput, adminId: string): Promise<AdminRaidItem> {
    return raids.createRaid(this.pool, input, adminId);
  }

  updateRaid(
    raidId: string,
    input: UpdateAdminRaidInput,
    adminId: string,
  ): Promise<AdminRaidItem | null> {
    return raids.updateRaid(this.pool, raidId, input, adminId);
  }

  saveRaidBossImage(raidId: string, image: RaidBossImage, adminId: string): Promise<Date | null> {
    return raidBossImages.saveRaidBossImage(this.pool, raidId, image, adminId);
  }

  removeRaidBossImage(raidId: string, adminId: string): Promise<boolean> {
    return raidBossImages.removeRaidBossImage(this.pool, raidId, adminId);
  }

  findRaidBossImage(raidId: string): Promise<StoredRaidBossImage | null> {
    return raidBossImages.findRaidBossImage(this.pool, raidId);
  }

  listAuditLogs(limit: number): Promise<AdminAuditLogItem[]> {
    return access.listAuditLogs(this.pool, limit);
  }

  listPublishedRoutes(limit: number): Promise<AdminLibraryRouteItem[]> {
    return libraryRoutes.listPublishedRoutes(this.pool, limit);
  }

  listCommunityRoutes(limit: number): Promise<AdminCommunityRouteItem[]> {
    return libraryRoutes.listCommunityRoutes(this.pool, limit);
  }

  getLibraryRouteDetail(routeId: string): Promise<AdminLibraryRouteDetail | null> {
    return libraryRoutes.getLibraryRouteDetail(this.pool, routeId);
  }

  removePublishedRoute(routeId: string, adminId: string): Promise<boolean> {
    return libraryRoutes.removePublishedRoute(this.pool, routeId, adminId);
  }
}
