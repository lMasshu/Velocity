import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { buildSuspectSignals } from '../../../core/services/adminSuspectRules.js';
import { PgAdminRepository } from './pgAdminRepo.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('administration PostgreSQL (PgAdminRepository)', () => {
  it('couvre RBAC admin, stats overview/RPG/santé, signalements + audit log et radar suspects', async () => {
    const pool = new pg.Pool({ connectionString: url });
    const repo = new PgAdminRepository(pool);

    const adminId = randomUUID();
    const suspendedAdminId = randomUUID();
    const suspectId = randomUUID();
    const reporterId = randomUUID();
    const blockerIds = [randomUUID(), randomUUID(), randomUUID()];
    const raidId = randomUUID();
    const reportId = randomUUID();
    const playerIds = [adminId, suspendedAdminId, suspectId, reporterId, ...blockerIds];

    try {
      await pool.query(
        `INSERT INTO players (id, username, email, password_hash, auth0_sub, role, account_status, level, experience, account_visibility, coach_enabled)
         VALUES
           ($1, $2, $3, 'scrypt$test', NULL, 'admin', 'active', 12, 11500, 'public', true),
           ($4, $5, $6, 'scrypt$test', NULL, 'admin', 'suspended', 5, 4200, 'private', false),
           ($7, $8, $9, 'scrypt$test', NULL, 'player', 'active', 7, 6500, 'public', false),
           ($10, $11, $12, NULL, $13, 'player', 'active', 2, 1200, 'private', true)`,
        [
          adminId, `adm_${adminId.slice(0, 8)}`, `${adminId}@admin.test`,
          suspendedAdminId, `sadm_${suspendedAdminId.slice(0, 8)}`, `${suspendedAdminId}@admin.test`,
          suspectId, `susp_${suspectId.slice(0, 8)}`, `${suspectId}@admin.test`,
          reporterId, `rep_${reporterId.slice(0, 8)}`, `${reporterId}@admin.test`, `google-oauth2|${reporterId}`,
        ],
      );

      for (const bId of blockerIds) {
        await pool.query(
          `INSERT INTO players (id, username, email, password_hash)
           VALUES ($1, $2, $3, 'scrypt$test')`,
          [bId, `blk_${bId.slice(0, 8)}`, `${bId}@admin.test`],
        );
        await pool.query(
          `INSERT INTO player_blocks (blocker_id, blocked_id) VALUES ($1, $2)`,
          [bId, suspectId],
        );
      }

      // 1. RBAC : seul un admin actif passe isAdmin
      expect(await repo.isAdmin(adminId)).toBe(true);
      expect(await repo.isAdmin(suspendedAdminId)).toBe(false);
      expect(await repo.isAdmin(suspectId)).toBe(false);
      expect(await repo.isAdmin('not-a-uuid')).toBe(false);

      // 2. Sortie en zone grise (30 km/h en course sur 10 min / 5 km) + gros gain XP 24h
      await pool.query(
        `INSERT INTO activities
           (player_id, activity_type, started_at, ended_at, distance_meters, duration_seconds, elevation_gain_meters, xp_earned, external_source, external_id)
         VALUES
           ($1, 'run', now() - interval '2 hours', now() - interval '1 hour 50 minutes', 5000, 600, 50, 4500, 'health-connect', $2)`,
        [suspectId, `hc-${suspectId}`],
      );

      // 3. Quête quotidienne complétée + raid + trophée réclamé
      await pool.query(
        `INSERT INTO daily_quests (player_id, quest_day, attempt)
         VALUES ($1, (now() AT TIME ZONE 'UTC')::date, '{"status":"completed"}')`,
        [adminId],
      );
      await pool.query(
        `INSERT INTO raids (id, name, max_health, current_health, location, status)
         VALUES ($1, 'Colosse Test', 10000, 6500, ST_SetSRID(ST_MakePoint(2.35, 48.85), 4326), 'active')`,
        [raidId],
      );
      await pool.query(
        `INSERT INTO player_achievement_claims (player_id, achievement_id, xp_awarded)
         VALUES ($1, 'first-activity', 100)`,
        [adminId],
      );

      // 4. Rafale de 3 rejets AntiCheatService
      for (let i = 0; i < 3; i++) {
        await repo.recordActivityRejection({
          playerId: suspectId,
          activityType: 'run',
          distanceMeters: 10000,
          durationSeconds: 300,
          speedKmh: 120,
          reason: 'Excessive speed: 120.0 km/h exceeds maximum plausible limit of 35 km/h for run',
        });
      }

      // 5. Signalement triche
      await pool.query(
        `INSERT INTO player_reports (id, reporter_id, reported_id, reason, message)
         VALUES ($1, $2, $3, 'cheating', 'Temps impossible sur 5 km')`,
        [reportId, reporterId, suspectId],
      );

      const overview = await repo.getOverviewStats('7d');
      expect(overview.range).toBe('7d');
      expect(overview.kpis.totalPlayers).toBeGreaterThanOrEqual(playerIds.length);
      expect(overview.kpis.activitiesInRange).toBeGreaterThanOrEqual(1);
      expect(overview.kpis.openReports).toBeGreaterThanOrEqual(1);
      expect(overview.dailySeries).toHaveLength(7);

      const rpg = await repo.getRpgStats();
      expect(rpg.levelDistribution.length).toBe(5);
      expect(rpg.dailyQuests.completed7d).toBeGreaterThanOrEqual(1);
      expect(rpg.raids.some((r) => r.id === raidId)).toBe(true);
      expect(rpg.topAchievements.some((a) => a.achievementId === 'first-activity')).toBe(true);

      const health = await repo.getHealthStats();
      expect(health.database.ok).toBe(true);
      expect(health.database.latencyMs).toBeGreaterThanOrEqual(0);
      expect(health.activityRejections.last24h).toBeGreaterThanOrEqual(3);
      expect(health.activityRejections.recent.some((r) => r.playerId === suspectId)).toBe(true);

      // 6. Annuaire filtré
      const accounts = await repo.listAccounts({ q: `susp_${suspectId.slice(0, 8)}`, status: 'active', limit: 10 });
      expect(accounts).toHaveLength(1);
      expect(accounts[0].id).toBe(suspectId);
      expect(accounts[0].openReportsCount).toBe(1);
      expect(accounts[0].blocksReceivedCount).toBe(3);

      // 7. Radar comptes suspects
      const candidates = await repo.listSuspectCandidates();
      const signals = buildSuspectSignals(candidates);
      const suspectSignal = signals.find((s) => s.playerId === suspectId);
      expect(suspectSignal).toBeDefined();
      expect(suspectSignal?.level).toBe(7);
      expect(suspectSignal?.rejectionsLast7d).toBe(3);
      expect(suspectSignal?.xpLast24h).toBeGreaterThanOrEqual(4500);
      expect(suspectSignal?.cheatingReports).toBe(1);
      expect(suspectSignal?.blocksReceived).toBe(3);
      expect(suspectSignal?.suspiciousActivities).toHaveLength(1);

      // 8. Signalement : list + update + audit log immuable
      const openReports = await repo.listReports({ status: 'open', reason: 'cheating', limit: 20 });
      expect(openReports.some((r) => r.id === reportId)).toBe(true);

      expect(await repo.updateReportStatus('invalid-id', 'reviewed', adminId)).toBe(false);
      expect(await repo.updateReportStatus(reportId, 'reviewed', adminId, 'Confirmé')).toBe(true);

      const audit = await pool.query<{ action: string; target_type: string; details: { newStatus: string; note?: string } }>(
        `SELECT action, target_type, details
           FROM admin_audit_logs
          WHERE admin_id = $1 AND target_id = $2`,
        [adminId, reportId],
      );
      expect(audit.rowCount).toBe(1);
      expect(audit.rows[0]).toMatchObject({
        action: 'report.status_updated',
        target_type: 'report',
        details: { newStatus: 'reviewed', note: 'Confirmé' },
      });

      // 9. Création / édition de raid admin + journal d'audit consultable
      const createdRaid = await repo.createRaid(
        {
          name: 'Colosse Admin',
          maxHealth: 80000,
          latitude: 48.8566,
          longitude: 2.3522,
          radiusMeters: 4000,
          elevationMultiplier: 1.75,
          runWeight: 1.2,
          bikeWeight: 0.9,
          swimWeight: 1.5,
        },
        adminId,
      );
      expect(createdRaid.currentHealth).toBe(80000);
      const updatedRaid = await repo.updateRaid(
        createdRaid.id,
        { status: 'expired', radiusMeters: 6000 },
        adminId,
      );
      expect(updatedRaid).toMatchObject({ id: createdRaid.id, status: 'expired', radiusMeters: 6000 });
      const adminRaids = await repo.listRaids(20);
      expect(adminRaids.some((r) => r.id === createdRaid.id)).toBe(true);
      const logs = await repo.listAuditLogs(10);
      expect(logs.some((l) => l.action === 'raid.created' && l.targetId === createdRaid.id)).toBe(true);

      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
      const imgUpdated = await repo.saveRaidBossImage(
        createdRaid.id,
        { bytes: pngBytes, mime: 'image/png' },
        adminId,
      );
      expect(imgUpdated).toBeInstanceOf(Date);
      const storedImg = await repo.findRaidBossImage(createdRaid.id);
      expect(storedImg?.mime).toBe('image/png');
      expect(storedImg?.bytes.equals(pngBytes)).toBe(true);
      expect(await repo.removeRaidBossImage(createdRaid.id, adminId)).toBe(true);
      expect(await repo.findRaidBossImage(createdRaid.id)).toBeNull();

      await pool.query('DELETE FROM raids WHERE id = $1', [createdRaid.id]);

      // 10. Sanctions de compte (warn -> suspend -> ban -> reactivate) + protection admin
      expect(await repo.moderateAccount(adminId, { action: 'ban', reason: 'Self' }, adminId)).toEqual({
        outcome: 'self_forbidden',
      });
      expect(
        await repo.moderateAccount(suspendedAdminId, { action: 'ban', reason: 'Admin target' }, adminId),
      ).toEqual({ outcome: 'admin_protected' });

      const warned = await repo.moderateAccount(
        suspectId,
        { action: 'warn', reason: 'Premier avertissement GPS' },
        adminId,
      );
      expect(warned.outcome).toBe('ok');
      if (warned.outcome === 'ok') {
        expect(warned.account.warningsCount).toBe(1);
        expect(warned.account.accountStatus).toBe('active');
      }

      const suspended = await repo.moderateAccount(
        suspectId,
        { action: 'suspend', durationHours: 48, reason: 'Suspension 48h' },
        adminId,
      );
      expect(suspended.outcome).toBe('ok');
      if (suspended.outcome === 'ok') {
        expect(suspended.account.accountStatus).toBe('suspended');
        expect(suspended.account.suspendedUntil).toBeTruthy();
      }

      const banned = await repo.moderateAccount(
        suspectId,
        { action: 'ban', reason: 'Bannissement définitif' },
        adminId,
      );
      expect(banned.outcome).toBe('ok');
      if (banned.outcome === 'ok') {
        expect(banned.account.accountStatus).toBe('banned');
        expect(banned.account.suspendedUntil).toBeNull();
      }

      const reactivated = await repo.moderateAccount(
        suspectId,
        { action: 'reactivate', reason: 'Compte rétabli' },
        adminId,
      );
      expect(reactivated.outcome).toBe('ok');
      if (reactivated.outcome === 'ok') {
        expect(reactivated.account.accountStatus).toBe('active');
      }
    } finally {
      // player_warnings et admin_audit_logs ont ON DELETE RESTRICT sur admin_id.
      await pool.query('DELETE FROM player_warnings WHERE admin_id = ANY($1::uuid[])', [playerIds]);
      await pool.query('DELETE FROM admin_audit_logs WHERE admin_id = ANY($1::uuid[])', [playerIds]);
      await pool.query('DELETE FROM raids WHERE id = $1', [raidId]);
      await pool.query('DELETE FROM players WHERE id = ANY($1::uuid[])', [playerIds]);
      await pool.end();
    }
  });
});
