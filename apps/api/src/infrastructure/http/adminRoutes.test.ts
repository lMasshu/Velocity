import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type {
  AccountModerationInput,
  AdminAccountItem,
  AdminAuditLogItem,
  AdminCommunityRouteItem,
  AdminHealthStats,
  AdminLibraryRouteDetail,
  AdminLibraryRouteItem,
  AdminOverviewStats,
  AdminRaidItem,
  AdminRepository,
  AdminRpgStats,
  NewActivityRejection,
  SuspectCandidates,
} from '../../core/ports/adminRepository.js';
import { InMemoryPlayerRepository } from '../repositories/inMemory/inMemoryPlayerRepo.js';
import type { StoredRaidBossImage } from '../../core/services/raidBossImage.js';
import { raidBossImagePath } from '../../core/services/raidBossImage.js';
import { buildApp } from './app.js';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,' +
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]).toString('base64');

const TEST_JWT_SECRET = 'test-secret-admin-routes-at-least-32-chars';

function createStubAdminRepo(
  adminIds: Set<string>,
  playerRepo?: InMemoryPlayerRepository,
): {
  repo: AdminRepository;
  rejections: NewActivityRejection[];
  updateReportSpy: ReturnType<typeof vi.fn>;
  publishedRoutes: AdminLibraryRouteItem[];
  communityRoutes: AdminCommunityRouteItem[];
} {
  const rejections: NewActivityRejection[] = [];
  const updateReportSpy = vi.fn(async (reportId: string) => reportId === EXISTING_REPORT_ID);
  const raidsStore: AdminRaidItem[] = [];
  const raidImages = new Map<string, StoredRaidBossImage>();
  const auditLogs: AdminAuditLogItem[] = [];
  const publishedRoutes: AdminLibraryRouteItem[] = [];
  const communityRoutes: AdminCommunityRouteItem[] = [];
  const warningsByPlayer = new Map<string, number>();

  const overview: AdminOverviewStats = {
    range: '30d',
    kpis: {
      totalPlayers: 12,
      newPlayersInRange: 4,
      dau: 3,
      wau: 7,
      mau: 10,
      activitiesInRange: 25,
      distanceKmInRange: 142.5,
      durationHoursInRange: 16.2,
      elevationMetersInRange: 1850,
      xpEarnedInRange: 9400,
      openReports: 1,
      simulatedActivitiesInRange: 2,
    },
    authBreakdown: {
      passwordOnly: 8,
      googleOnly: 3,
      both: 1,
      privateAccounts: 2,
      coachEnabled: 5,
      passkeyAccounts: 3,
    },
    dailySeries: [{ day: '2026-12-03', newPlayers: 1, activities: 3, distanceKm: 18.4, xpEarned: 750 }],
    sportsBreakdown: [{ sport: 'run', activities: 20, distanceKm: 110 }],
    sourcesBreakdown: [{ source: 'app', activities: 22 }],
    social: {
      followsInRange: 9,
      messagesInRange: 30,
      blocksTotal: 2,
      coachReportsInRange: 4,
      groupMessagesInRange: 42,
    },
    teamsAndDuels: {
      activeTeams: 4,
      teamMembers: 15,
      activeDuels: 1,
      closedDuelsInRange: 3,
    },
    routeLibrary: {
      communityRoutes: 7,
      publishedRoutes: 5,
      importedRoutes: 6,
      completionsInRange: 14,
    },
  };

  const rpg: AdminRpgStats = {
    levelDistribution: [{ bucket: 'Niv. 1', players: 6 }],
    dailyQuests: { attempts7d: 10, uniquePlayers7d: 6, completed7d: 7 },
    raids: [],
    topAchievements: [{ achievementId: 'first-activity', claims: 8, totalXp: 400 }],
  };

  const health: AdminHealthStats = {
    checkedAt: '2026-12-03T18:00:00.000Z',
    database: { ok: true, latencyMs: 1.4 },
    raidJobs: { pending: 0, failed: 0, lastErrors: [] },
    strava: { connectedPlayers: 2, exportsByState: { published: 5 } },
    activityRejections: { last24h: 1, last7d: 3, recent: [] },
    androidPush: {
      activeInstallations: 5,
      pendingDeliveries: 2,
      retriedDeliveries: 1,
    },
  };

  const candidates: SuspectCandidates = {
    speedAnomalies: [],
    rejectionBursts: [
      {
        playerId: randomUUID(),
        username: 'suspect_bot',
        level: 3,
        accountStatus: 'active',
        rejectionsLast7d: 6,
        lastReason: 'Excessive speed: 95.0 km/h',
      },
    ],
    xpSpikes: [],
    flaggedAccounts: [],
  };

  const repo: AdminRepository = {
    isAdmin: async (playerId) => adminIds.has(playerId),
    recordActivityRejection: async (rejection) => {
      rejections.push(rejection);
    },
    getOverviewStats: async (range) => ({ ...overview, range }),
    getRpgStats: async () => rpg,
    getHealthStats: async () => health,
    listReports: async () => [],
    updateReportStatus: updateReportSpy,
    listAccounts: async () => [
      {
        id: randomUUID(),
        username: 'alice_run',
        email: 'alice@example.com',
        role: 'player',
        accountStatus: 'active',
        accountVisibility: 'public',
        level: 4,
        experience: 3200,
        practicedSport: 'run',
        activitiesCount: 12,
        openReportsCount: 0,
        blocksReceivedCount: 0,
        warningsCount: 0,
        suspendedUntil: null,
        moderationNote: null,
        createdAt: '2026-11-01T10:00:00.000Z',
      },
    ],
    moderateAccount: async (playerId: string, input: AccountModerationInput, adminId: string) => {
      if (playerId === adminId) return { outcome: 'self_forbidden' };
      const target = playerRepo ? await playerRepo.findById(playerId) : null;
      if (!target) return { outcome: 'not_found' };
      if (adminIds.has(playerId) && input.action !== 'reactivate') {
        return { outcome: 'admin_protected' };
      }
      if (input.action === 'warn') {
        warningsByPlayer.set(playerId, (warningsByPlayer.get(playerId) ?? 0) + 1);
        playerRepo!.setModerationStatus(playerId, target.accountStatus ?? 'active', target.suspendedUntil ?? null, input.reason);
      } else if (input.action === 'suspend') {
        const until = new Date(Date.now() + input.durationHours * 3600_000);
        playerRepo!.setModerationStatus(playerId, 'suspended', until, input.reason);
      } else if (input.action === 'ban') {
        playerRepo!.setModerationStatus(playerId, 'banned', null, input.reason);
      } else {
        playerRepo!.setModerationStatus(playerId, 'active', null, input.reason ?? null);
      }
      const updated = (await playerRepo!.findById(playerId))!;
      const account: AdminAccountItem = {
        id: updated.id,
        username: updated.username,
        email: updated.email,
        role: adminIds.has(updated.id) ? 'admin' : 'player',
        accountStatus: updated.accountStatus ?? 'active',
        accountVisibility: updated.accountVisibility ?? 'public',
        level: updated.level,
        experience: updated.experience,
        practicedSport: updated.practicedSport ?? null,
        activitiesCount: 0,
        openReportsCount: 0,
        blocksReceivedCount: 0,
        warningsCount: warningsByPlayer.get(playerId) ?? 0,
        suspendedUntil: updated.suspendedUntil ? updated.suspendedUntil.toISOString() : null,
        moderationNote: updated.moderationNote ?? null,
        createdAt: updated.createdAt.toISOString(),
      };
      return { outcome: 'ok', account };
    },
    listSuspectCandidates: async () => candidates,
    listRaids: async () => raidsStore,
    createRaid: async (input, adminId) => {
      const id = randomUUID();
      const updatedAt = input.bossImage ? new Date('2026-12-03T18:00:00.000Z') : null;
      if (input.bossImage && updatedAt) {
        raidImages.set(id, { ...input.bossImage, updatedAt });
      }
      const raid: AdminRaidItem = {
        id,
        name: input.name,
        status: 'active',
        maxHealth: input.maxHealth,
        currentHealth: input.maxHealth,
        latitude: input.latitude,
        longitude: input.longitude,
        radiusMeters: input.radiusMeters,
        hasTerritory: false,
        elevationMultiplier: input.elevationMultiplier,
        runWeight: input.runWeight,
        bikeWeight: input.bikeWeight,
        swimWeight: input.swimWeight,
        opensAt: input.opensAt ?? '2026-12-03T18:00:00.000Z',
        expiresAt: input.expiresAt ?? null,
        finishedAt: null,
        participants: 0,
        totalDamage: 0,
        imageUrl: raidBossImagePath(id, updatedAt),
        createdAt: '2026-12-03T18:00:00.000Z',
      };
      raidsStore.unshift(raid);
      auditLogs.unshift({
        id: randomUUID(),
        adminId,
        adminUsername: 'chef_club',
        action: 'raid.created',
        targetType: 'raid',
        targetId: raid.id,
        details: { name: raid.name },
        createdAt: '2026-12-03T18:00:00.000Z',
      });
      return raid;
    },
    updateRaid: async (raidId, input, adminId) => {
      const found = raidsStore.find((r) => r.id === raidId);
      if (!found) return null;
      Object.assign(found, input);
      auditLogs.unshift({
        id: randomUUID(),
        adminId,
        adminUsername: 'chef_club',
        action: 'raid.updated',
        targetType: 'raid',
        targetId: found.id,
        details: { newStatus: found.status },
        createdAt: '2026-12-03T18:05:00.000Z',
      });
      return found;
    },
    saveRaidBossImage: async (raidId, image, adminId) => {
      const found = raidsStore.find((r) => r.id === raidId);
      if (!found) return null;
      const updatedAt = new Date('2026-12-03T18:10:00.000Z');
      raidImages.set(raidId, { ...image, updatedAt });
      found.imageUrl = raidBossImagePath(raidId, updatedAt);
      auditLogs.unshift({
        id: randomUUID(),
        adminId,
        adminUsername: 'chef_club',
        action: 'raid.image_updated',
        targetType: 'raid',
        targetId: raidId,
        details: { mime: image.mime },
        createdAt: '2026-12-03T18:10:00.000Z',
      });
      return updatedAt;
    },
    removeRaidBossImage: async (raidId, adminId) => {
      const found = raidsStore.find((r) => r.id === raidId);
      if (!found) return false;
      raidImages.delete(raidId);
      found.imageUrl = null;
      auditLogs.unshift({
        id: randomUUID(),
        adminId,
        adminUsername: 'chef_club',
        action: 'raid.image_removed',
        targetType: 'raid',
        targetId: raidId,
        details: {},
        createdAt: '2026-12-03T18:15:00.000Z',
      });
      return true;
    },
    findRaidBossImage: async (raidId) => raidImages.get(raidId) ?? null,
    listAuditLogs: async () => auditLogs,
    listPublishedRoutes: async (limit) => publishedRoutes.slice(0, limit),
    listCommunityRoutes: async (limit) => communityRoutes.slice(0, limit),
    getLibraryRouteDetail: async (routeId): Promise<AdminLibraryRouteDetail | null> => {
      const pub = publishedRoutes.find((route) => route.id === routeId);
      if (pub) {
        return {
          id: pub.id,
          kind: 'published',
          name: pub.name,
          activityType: pub.activityType,
          distanceMeters: pub.distanceMeters,
          elevationGainMeters: pub.elevationGainMeters,
          medianDurationSeconds: pub.medianDurationSeconds,
          isLoop: pub.isLoop,
          playerCount: pub.playerCount,
          completionCount: pub.completionCount,
          completions30d: pub.completionCount,
          createdAt: pub.publishedAt,
          publishedAt: pub.publishedAt,
          shown: pub.shown,
          publicMaskMeters: 200,
          publishMaskMeters: 200,
          publicStart: pub.shown ? { lat: 48.8566, lng: 2.3522 } : null,
          publicTrackSegments: pub.shown ? [[[2.3522, 48.8566], [2.3622, 48.8666]]] : [],
          publisher: {
            ...pub.publisher,
            publishedRoutesCount: publishedRoutes.filter((r) => r.publisher.id === pub.publisher.id).length,
          },
        };
      }
      const comm = communityRoutes.find((route) => route.id === routeId);
      if (comm) {
        return {
          id: comm.id,
          kind: 'community',
          name: comm.name,
          activityType: comm.activityType,
          distanceMeters: comm.distanceMeters,
          elevationGainMeters: comm.elevationGainMeters,
          medianDurationSeconds: comm.medianDurationSeconds,
          isLoop: comm.isLoop,
          playerCount: comm.playerCount,
          completionCount: comm.completionCount,
          completions30d: comm.completionCount,
          createdAt: comm.createdAt,
          publishedAt: null,
          shown: comm.shown,
          publicMaskMeters: 200,
          publishMaskMeters: null,
          publicStart: comm.shown ? { lat: 45.764, lng: 4.8357 } : null,
          publicTrackSegments: comm.shown ? [[[4.8357, 45.764], [4.8457, 45.774]]] : [],
          publisher: null,
        };
      }
      return null;
    },
    removePublishedRoute: async (routeId, adminId) => {
      const index = publishedRoutes.findIndex((route) => route.id === routeId);
      if (index < 0) return false;
      const [removed] = publishedRoutes.splice(index, 1);
      auditLogs.unshift({
        id: randomUUID(),
        adminId,
        adminUsername: 'chef_club',
        action: 'route.removed',
        targetType: 'route',
        targetId: routeId,
        details: { name: removed.name, publisherId: removed.publisher.id },
        createdAt: '2026-12-10T18:00:00.000Z',
      });
      return true;
    },
  };

  return { repo, rejections, updateReportSpy, publishedRoutes, communityRoutes };
}

const EXISTING_REPORT_ID = '11111111-1111-4111-8111-111111111111';
const UNKNOWN_REPORT_ID = '22222222-2222-4222-8222-222222222222';

async function registerPlayer(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  username: string,
): Promise<{ token: string; id: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email, username, password: 'Password!12345' },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json();
  return { token: body.token, id: body.player.id };
}

describe('Routes /api/admin/* et journalisation AntiCheat', () => {
  it('refuse sans jeton (401), refuse un joueur non-admin (403) et autorise un admin vérifié en base (200)', async () => {
    const adminIds = new Set<string>();
    const { repo } = createStubAdminRepo(adminIds);
    const app = await buildApp({ jwtSecret: TEST_JWT_SECRET, adminRepo: repo });

    const player = await registerPlayer(app, 'player@example.com', 'joueur_std');
    const admin = await registerPlayer(app, 'admin@example.com', 'chef_club');
    adminIds.add(admin.id);

    const noAuth = await app.inject({ method: 'GET', url: '/api/admin/me' });
    expect(noAuth.statusCode).toBe(401);

    // Même avec un en-tête client forgé, un non-admin doit recevoir 403.
    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/admin/me',
      headers: {
        authorization: `Bearer ${player.token}`,
        'x-admin': 'true',
        'x-role': 'admin',
      },
    });
    expect(forbidden.statusCode).toBe(403);

    const okMe = await app.inject({
      method: 'GET',
      url: '/api/admin/me',
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(okMe.statusCode).toBe(200);
    expect(okMe.headers['cache-control']).toBe('no-store');
    expect(okMe.json()).toEqual({
      id: admin.id,
      username: 'chef_club',
      email: 'admin@example.com',
      role: 'admin',
    });

    await app.close();
  });

  it('renvoie 503 si adminRepo est absent', async () => {
    const app = await buildApp({ jwtSecret: TEST_JWT_SECRET });
    const player = await registerPlayer(app, 'solo@example.com', 'solo_user');

    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/stats/overview',
      headers: { authorization: `Bearer ${player.token}` },
    });
    expect(res.statusCode).toBe(503);

    await app.close();
  });

  it('valide les paramètres Zod, trace l’identifiant admin du JWT sur PATCH /reports/:id et n’expose aucun secret', async () => {
    const adminIds = new Set<string>();
    const { repo, updateReportSpy } = createStubAdminRepo(adminIds);
    const app = await buildApp({ jwtSecret: TEST_JWT_SECRET, adminRepo: repo });
    const admin = await registerPlayer(app, 'admin2@example.com', 'mod_admin');
    adminIds.add(admin.id);
    const auth = { authorization: `Bearer ${admin.token}` };

    const badRange = await app.inject({
      method: 'GET',
      url: '/api/admin/stats/overview?range=365d',
      headers: auth,
    });
    expect(badRange.statusCode).toBe(400);

    const goodOverview = await app.inject({
      method: 'GET',
      url: '/api/admin/stats/overview?range=7d',
      headers: auth,
    });
    expect(goodOverview.statusCode).toBe(200);
    const overviewBody = goodOverview.json();
    expect(overviewBody.range).toBe('7d');
    expect(overviewBody.kpis.simulatedActivitiesInRange).toBe(2);
    expect(overviewBody.authBreakdown.passkeyAccounts).toBe(3);
    expect(overviewBody.social.groupMessagesInRange).toBe(42);
    expect(overviewBody.teamsAndDuels.activeTeams).toBe(4);
    expect(overviewBody.routeLibrary.completionsInRange).toBe(14);

    const goodHealth = await app.inject({
      method: 'GET',
      url: '/api/admin/stats/health',
      headers: auth,
    });
    expect(goodHealth.statusCode).toBe(200);
    const healthBody = goodHealth.json();
    expect(healthBody.androidPush.activeInstallations).toBe(5);
    expect(healthBody.androidPush.retriedDeliveries).toBe(1);

    const accountsRes = await app.inject({
      method: 'GET',
      url: '/api/admin/accounts?q=alice',
      headers: auth,
    });
    expect(accountsRes.statusCode).toBe(200);
    const firstAccount = accountsRes.json().accounts[0];
    expect(firstAccount).not.toHaveProperty('passwordHash');
    expect(firstAccount).not.toHaveProperty('password_hash');
    expect(firstAccount).not.toHaveProperty('credentials');

    const suspectsRes = await app.inject({
      method: 'GET',
      url: '/api/admin/suspects',
      headers: auth,
    });
    expect(suspectsRes.statusCode).toBe(200);
    expect(suspectsRes.json().suspects).toHaveLength(1);
    expect(suspectsRes.json().suspects[0].severity).toBe('high');

    const badUuid = await app.inject({
      method: 'PATCH',
      url: '/api/admin/reports/not-a-uuid',
      headers: auth,
      payload: { status: 'reviewed' },
    });
    expect(badUuid.statusCode).toBe(400);

    const notFound = await app.inject({
      method: 'PATCH',
      url: `/api/admin/reports/${UNKNOWN_REPORT_ID}`,
      headers: auth,
      payload: { status: 'dismissed' },
    });
    expect(notFound.statusCode).toBe(404);

    const updated = await app.inject({
      method: 'PATCH',
      url: `/api/admin/reports/${EXISTING_REPORT_ID}`,
      headers: auth,
      payload: { status: 'reviewed', note: 'Vérifié manuellement' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toEqual({
      updated: true,
      id: EXISTING_REPORT_ID,
      status: 'reviewed',
    });
    expect(updateReportSpy).toHaveBeenCalledWith(
      EXISTING_REPORT_ID,
      'reviewed',
      admin.id,
      'Vérifié manuellement',
    );

    await app.close();
  });

  it('journalise les rejets AntiCheatService sans jamais bloquer ni casser la réponse 400 client', async () => {
    const adminIds = new Set<string>();
    const { repo, rejections } = createStubAdminRepo(adminIds);
    const app = await buildApp({ jwtSecret: TEST_JWT_SECRET, adminRepo: repo });
    const runner = await registerPlayer(app, 'runner@example.com', 'runner_fast');

    const res = await app.inject({
      method: 'POST',
      url: '/api/activities',
      headers: { authorization: `Bearer ${runner.token}` },
      payload: {
        activityType: 'run',
        startedAt: '2026-12-03T10:00:00.000Z',
        endedAt: '2026-12-03T10:10:00.000Z',
        durationSeconds: 600,
        distanceMeters: 15000, // 90 km/h à pied -> rejeté (> 35 km/h)
        elevationGainMeters: 0,
        coordinates: [],
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('ACTIVITY_REJECTED');
    expect(rejections).toHaveLength(1);
    expect(rejections[0]).toMatchObject({
      playerId: runner.id,
      activityType: 'run',
      distanceMeters: 15000,
      durationSeconds: 600,
      speedKmh: 90,
    });
    await app.close();

    // Même si la journalisation échoue en base, le client reçoit toujours 400 ACTIVITY_REJECTED.
    const failingApp = await buildApp({
      jwtSecret: TEST_JWT_SECRET,
      rejectionLogger: {
        recordActivityRejection: async () => {
          throw new Error('DB indisponible');
        },
      },
    });
    const runner2 = await registerPlayer(failingApp, 'runner2@example.com', 'runner_fail');
    const res2 = await failingApp.inject({
      method: 'POST',
      url: '/api/activities',
      headers: { authorization: `Bearer ${runner2.token}` },
      payload: {
        activityType: 'run',
        startedAt: '2026-12-03T10:00:00.000Z',
        endedAt: '2026-12-03T10:10:00.000Z',
        durationSeconds: 600,
        distanceMeters: 15000,
        elevationGainMeters: 0,
        coordinates: [],
      },
    });
    expect(res2.statusCode).toBe(400);
    expect(res2.json().code).toBe('ACTIVITY_REJECTED');
    await failingApp.close();
  });

  it('permet de créer, modifier et lister des raids admin ainsi que le journal d’audit', async () => {
    const adminIds = new Set<string>();
    const { repo } = createStubAdminRepo(adminIds);
    const app = await buildApp({ jwtSecret: TEST_JWT_SECRET, adminRepo: repo });
    const admin = await registerPlayer(app, 'raidmaster@example.com', 'raid_master');
    adminIds.add(admin.id);
    const auth = { authorization: `Bearer ${admin.token}` };

    const invalidRaid = await app.inject({
      method: 'POST',
      url: '/api/admin/raids',
      headers: auth,
      payload: { name: 'X', maxHealth: 10, latitude: 120, longitude: 2.3, radiusMeters: 50 },
    });
    expect(invalidRaid.statusCode).toBe(400);

    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/raids',
      headers: auth,
      payload: {
        name: 'Boucles du Parc',
        maxHealth: 50000,
        latitude: 45.777,
        longitude: 4.855,
        radiusMeters: 3000,
        elevationMultiplier: 2,
        runWeight: 1.2,
        bikeWeight: 0.8,
        swimWeight: 1.5,
      },
    });
    expect(created.statusCode).toBe(201);
    const raidId = created.json().raid.id as string;

    const updated = await app.inject({
      method: 'PATCH',
      url: `/api/admin/raids/${raidId}`,
      headers: auth,
      payload: { status: 'expired', radiusMeters: 4500 },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().raid).toMatchObject({ id: raidId, status: 'expired', radiusMeters: 4500 });

    const listRes = await app.inject({ method: 'GET', url: '/api/admin/raids', headers: auth });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().raids).toHaveLength(1);

    const logsRes = await app.inject({ method: 'GET', url: '/api/admin/audit-logs', headers: auth });
    expect(logsRes.statusCode).toBe(200);
    expect(logsRes.json().logs.map((l: { action: string }) => l.action)).toEqual([
      'raid.updated',
      'raid.created',
    ]);

    // Upload d'une image de boss invalide (octets texte déguisés en PNG) -> 400
    const fakeImg = await app.inject({
      method: 'PUT',
      url: `/api/admin/raids/${raidId}/image`,
      headers: auth,
      payload: { image: 'data:image/png;base64,' + Buffer.from('not-a-png').toString('base64') },
    });
    expect(fakeImg.statusCode).toBe(400);

    // Upload PNG valide -> 200 + lecture publique sécurisée + suppression
    const okImg = await app.inject({
      method: 'PUT',
      url: `/api/admin/raids/${raidId}/image`,
      headers: auth,
      payload: { image: TINY_PNG_DATA_URL },
    });
    expect(okImg.statusCode).toBe(200);
    expect(okImg.json().imageUrl).toContain(`/api/raids/${raidId}/image?v=`);

    const servedImg = await app.inject({ method: 'GET', url: `/api/raids/${raidId}/image` });
    expect(servedImg.statusCode).toBe(200);
    expect(servedImg.headers['content-type']).toBe('image/png');
    expect(servedImg.headers['x-content-type-options']).toBe('nosniff');

    const delImg = await app.inject({
      method: 'DELETE',
      url: `/api/admin/raids/${raidId}/image`,
      headers: auth,
    });
    expect(delImg.statusCode).toBe(200);
    expect(delImg.json()).toEqual({ imageUrl: null });

    const goneImg = await app.inject({ method: 'GET', url: `/api/raids/${raidId}/image` });
    expect(goneImg.statusCode).toBe(404);

    await app.close();
  });

  it('applique avertissement, suspension temporaire, bannissement et réactivation avec coupure immédiate du JWT et du login', async () => {
    const adminIds = new Set<string>();
    const playerRepo = new InMemoryPlayerRepository();
    const { repo } = createStubAdminRepo(adminIds, playerRepo);
    const app = await buildApp({ jwtSecret: TEST_JWT_SECRET, playerRepo, adminRepo: repo });

    const admin = await registerPlayer(app, 'modboss@example.com', 'mod_boss');
    const otherAdmin = await registerPlayer(app, 'modboss2@example.com', 'mod_boss2');
    const target = await registerPlayer(app, 'badplayer@example.com', 'bad_player');
    adminIds.add(admin.id);
    adminIds.add(otherAdmin.id);
    const adminAuth = { authorization: `Bearer ${admin.token}` };
    const targetAuth = { authorization: `Bearer ${target.token}` };

    // Auto-sanction et sanction d'un autre admin interdites
    const selfBan = await app.inject({
      method: 'POST',
      url: `/api/admin/accounts/${admin.id}/moderation`,
      headers: adminAuth,
      payload: { action: 'ban', reason: 'Test' },
    });
    expect(selfBan.statusCode).toBe(400);

    const adminBan = await app.inject({
      method: 'POST',
      url: `/api/admin/accounts/${otherAdmin.id}/moderation`,
      headers: adminAuth,
      payload: { action: 'ban', reason: 'Test' },
    });
    expect(adminBan.statusCode).toBe(403);

    // 1. Avertir : compte reste actif, compteur d'avertissements incrémenté
    const warnRes = await app.inject({
      method: 'POST',
      url: `/api/admin/accounts/${target.id}/moderation`,
      headers: adminAuth,
      payload: { action: 'warn', reason: 'Propos déplacés en messagerie' },
    });
    expect(warnRes.statusCode).toBe(200);
    expect(warnRes.json().account).toMatchObject({
      accountStatus: 'active',
      warningsCount: 1,
      moderationNote: 'Propos déplacés en messagerie',
    });
    expect((await app.inject({ method: 'GET', url: '/api/players/me', headers: targetAuth })).statusCode).toBe(200);

    // 2. Suspendre 24h : coupe immédiatement le JWT actif et refuse la connexion
    const suspRes = await app.inject({
      method: 'POST',
      url: `/api/admin/accounts/${target.id}/moderation`,
      headers: adminAuth,
      payload: { action: 'suspend', durationHours: 24, reason: 'Récidive triche GPS' },
    });
    expect(suspRes.statusCode).toBe(200);
    expect(suspRes.json().account.accountStatus).toBe('suspended');
    expect(suspRes.json().account.suspendedUntil).toBeTruthy();

    const blockedMe = await app.inject({ method: 'GET', url: '/api/players/me', headers: targetAuth });
    expect(blockedMe.statusCode).toBe(403);
    expect(blockedMe.json().code).toBe('ACCOUNT_SUSPENDED');

    const blockedLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'badplayer@example.com', password: 'Password!12345' },
    });
    expect(blockedLogin.statusCode).toBe(403);
    expect(blockedLogin.json().code).toBe('ACCOUNT_SUSPENDED');

    // 3. Bannir définitivement
    const banRes = await app.inject({
      method: 'POST',
      url: `/api/admin/accounts/${target.id}/moderation`,
      headers: adminAuth,
      payload: { action: 'ban', reason: 'Usurpation avérée' },
    });
    expect(banRes.statusCode).toBe(200);
    expect(banRes.json().account.accountStatus).toBe('banned');
    const bannedMe = await app.inject({ method: 'GET', url: '/api/players/me', headers: targetAuth });
    expect(bannedMe.statusCode).toBe(403);
    expect(bannedMe.json().code).toBe('ACCOUNT_BANNED');

    // 4. Réactiver : le compte retrouve l'accès
    const reactRes = await app.inject({
      method: 'POST',
      url: `/api/admin/accounts/${target.id}/moderation`,
      headers: adminAuth,
      payload: { action: 'reactivate', reason: 'Erreur levée après appel' },
    });
    expect(reactRes.statusCode).toBe(200);
    expect(reactRes.json().account.accountStatus).toBe('active');
    expect((await app.inject({ method: 'GET', url: '/api/players/me', headers: targetAuth })).statusCode).toBe(200);

    await app.close();
  });

  it('liste les parcours publiés et communautaires, renvoie le détail et retire un parcours publié (#203)', async () => {
    const adminIds = new Set<string>();
    const { repo, publishedRoutes, communityRoutes } = createStubAdminRepo(adminIds);
    const app = await buildApp({ jwtSecret: TEST_JWT_SECRET, adminRepo: repo });
    const player = await registerPlayer(app, 'auteur@example.com', 'auteur_parcours');
    const admin = await registerPlayer(app, 'admin@example.com', 'chef_club');
    adminIds.add(admin.id);
    const routeId = randomUUID();
    const communityId = randomUUID();
    publishedRoutes.push({
      id: routeId,
      name: 'Nom déplacé',
      activityType: 'run',
      distanceMeters: 5200,
      elevationGainMeters: 85,
      medianDurationSeconds: 1620,
      isLoop: true,
      playerCount: 1,
      completionCount: 2,
      publishedAt: '2026-12-10T17:00:00.000Z',
      shown: true,
      publisher: { id: player.id, username: 'auteur_parcours', accountStatus: 'active', restricted: false },
    });
    communityRoutes.push({
      id: communityId,
      name: null,
      activityType: 'trail',
      distanceMeters: 9400,
      elevationGainMeters: 310,
      medianDurationSeconds: 3420,
      isLoop: false,
      playerCount: 5,
      completionCount: 14,
      createdAt: '2026-11-20T09:00:00.000Z',
      shown: true,
    });
    const adminAuth = { authorization: `Bearer ${admin.token}` };

    // Un joueur ne liste, ne consulte ni ne retire rien.
    const playerAuth = { authorization: `Bearer ${player.token}` };
    expect((await app.inject({ method: 'GET', url: '/api/admin/routes', headers: playerAuth })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/admin/routes/${communityId}`, headers: playerAuth })).statusCode).toBe(403);
    const refused = await app.inject({ method: 'DELETE', url: `/api/admin/routes/${routeId}`, headers: playerAuth });
    expect(refused.statusCode).toBe(403);
    expect(publishedRoutes).toHaveLength(1);

    const listed = await app.inject({ method: 'GET', url: '/api/admin/routes', headers: adminAuth });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().routes).toEqual([expect.objectContaining({ id: routeId, name: 'Nom déplacé' })]);
    expect(listed.json().communityRoutes).toEqual([expect.objectContaining({ id: communityId, playerCount: 5 })]);

    expect((await app.inject({ method: 'GET', url: '/api/admin/routes/pas-un-uuid', headers: adminAuth })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `/api/admin/routes/${randomUUID()}`, headers: adminAuth })).statusCode).toBe(404);
    const detail = await app.inject({ method: 'GET', url: `/api/admin/routes/${communityId}`, headers: adminAuth });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().route).toMatchObject({
      id: communityId,
      kind: 'community',
      elevationGainMeters: 310,
      publicMaskMeters: 200,
      publicStart: { lat: 45.764, lng: 4.8357 },
    });
    expect(detail.json().route.publicTrackSegments).toHaveLength(1);

    expect((await app.inject({ method: 'DELETE', url: '/api/admin/routes/pas-un-uuid', headers: adminAuth })).statusCode).toBe(400);
    const removed = await app.inject({ method: 'DELETE', url: `/api/admin/routes/${routeId}`, headers: adminAuth });
    expect(removed.statusCode).toBe(204);
    expect(publishedRoutes).toHaveLength(0);
    const again = await app.inject({ method: 'DELETE', url: `/api/admin/routes/${routeId}`, headers: adminAuth });
    expect(again.statusCode).toBe(404);

    const logs = (await app.inject({ method: 'GET', url: '/api/admin/audit-logs', headers: adminAuth })).json().logs;
    expect(logs[0]).toMatchObject({ action: 'route.removed', targetType: 'route', targetId: routeId, adminId: admin.id });

    await app.close();
  });
});
