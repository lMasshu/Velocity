import type { Pool } from 'pg';
import type {
  AccountModerationInput,
  AccountModerationResult,
  AccountStatus,
  AdminAccountItem,
} from '../../../../core/ports/adminRepository.js';
import { isUuid } from '../pgErrors.js';
import { toIsoString, escapeLike } from './shared.js';

// Comptes joueurs : recherche et sanctions
// (avertissement, suspension, bannissement, réactivation).

export async function listAccounts(
  pool: Pool,
  filters: {
    q?: string;
    status?: AccountStatus;
    limit: number;
  },
): Promise<AdminAccountItem[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  const search = filters.q?.trim();
  if (search) {
    params.push(`%${escapeLike(search)}%`);
    const p = `$${params.length}`;
    conditions.push(`(p.username ILIKE ${p} ESCAPE '\\' OR p.email::text ILIKE ${p} ESCAPE '\\')`);
  }
  if (filters.status) {
    params.push(filters.status);
    conditions.push(`p.account_status = $${params.length}`);
  }
  params.push(filters.limit);
  const limitParam = `$${params.length}`;
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  // Liste blanche stricte : jamais de password_hash, auth0_sub, avatar_image ni credentials Strava.
  const { rows } = await pool.query<{
    id: string;
    username: string;
    email: string;
    role: 'player' | 'admin';
    account_status: AccountStatus;
    account_visibility: 'public' | 'private';
    level: number;
    experience: number;
    practiced_sport: string | null;
    activities_count: string;
    open_reports_count: string;
    blocks_received_count: string;
    warnings_count: string;
    suspended_until: Date | null;
    moderation_note: string | null;
    created_at: Date;
  }>(
    `SELECT
       p.id,
       p.username,
       p.email::text AS email,
       p.role,
       p.account_status,
       p.account_visibility,
       p.level,
       p.experience,
       p.practiced_sport,
       (SELECT COUNT(*)::bigint FROM activities a WHERE a.player_id = p.id) AS activities_count,
       (SELECT COUNT(*)::bigint FROM player_reports pr WHERE pr.reported_id = p.id AND pr.status = 'open') AS open_reports_count,
       (SELECT COUNT(*)::bigint FROM player_blocks pb WHERE pb.blocked_id = p.id) AS blocks_received_count,
       (SELECT COUNT(*)::bigint FROM player_warnings pw WHERE pw.player_id = p.id) AS warnings_count,
       p.suspended_until,
       p.moderation_note,
       p.created_at
     FROM players p
     ${whereClause}
     ORDER BY p.created_at DESC
     LIMIT ${limitParam}`,
    params,
  );

  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    email: row.email,
    role: row.role,
    accountStatus: row.account_status,
    accountVisibility: row.account_visibility,
    level: Number(row.level),
    experience: Number(row.experience),
    practicedSport: row.practiced_sport,
    activitiesCount: Number(row.activities_count),
    openReportsCount: Number(row.open_reports_count),
    blocksReceivedCount: Number(row.blocks_received_count),
    warningsCount: Number(row.warnings_count),
    suspendedUntil: row.suspended_until ? toIsoString(row.suspended_until) : null,
    moderationNote: row.moderation_note,
    createdAt: toIsoString(row.created_at),
  }));
}

export async function moderateAccount(
  pool: Pool,
  playerId: string,
  input: AccountModerationInput,
  adminId: string,
): Promise<AccountModerationResult> {
  if (!isUuid(playerId) || !isUuid(adminId)) return { outcome: 'not_found' };
  if (playerId.toLowerCase() === adminId.toLowerCase()) return { outcome: 'self_forbidden' };

  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    const targetRes = await client.query<{
      id: string;
      role: 'player' | 'admin';
      account_status: AccountStatus;
    }>(`SELECT id, role, account_status FROM players WHERE id = $1 FOR UPDATE`, [playerId]);

    if (targetRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return { outcome: 'not_found' };
    }
    const target = targetRes.rows[0];
    if (target.role === 'admin' && input.action !== 'reactivate') {
      await client.query('ROLLBACK');
      return { outcome: 'admin_protected' };
    }

    let auditAction: string;
    let auditDetails: Record<string, unknown>;

    if (input.action === 'warn') {
      await client.query(
        `INSERT INTO player_warnings (player_id, admin_id, reason) VALUES ($1, $2, $3)`,
        [playerId, adminId, input.reason],
      );
      await client.query(
        `UPDATE players SET moderation_note = $2 WHERE id = $1`,
        [playerId, input.reason],
      );
      auditAction = 'account.warned';
      auditDetails = { reason: input.reason };
    } else if (input.action === 'suspend') {
      const suspendedUntil = new Date(Date.now() + input.durationHours * 3600_000).toISOString();
      await client.query(
        `UPDATE players
            SET account_status = 'suspended',
                suspended_until = $2::timestamptz,
                moderation_note = $3
          WHERE id = $1`,
        [playerId, suspendedUntil, input.reason],
      );
      auditAction = 'account.suspended';
      auditDetails = {
        previousStatus: target.account_status,
        durationHours: input.durationHours,
        suspendedUntil,
        reason: input.reason,
      };
    } else if (input.action === 'ban') {
      await client.query(
        `UPDATE players
            SET account_status = 'banned',
                suspended_until = NULL,
                moderation_note = $2
          WHERE id = $1`,
        [playerId, input.reason],
      );
      auditAction = 'account.banned';
      auditDetails = {
        previousStatus: target.account_status,
        reason: input.reason,
      };
    } else {
      await client.query(
        `UPDATE players
            SET account_status = 'active',
                suspended_until = NULL,
                moderation_note = $2
          WHERE id = $1`,
        [playerId, input.reason ?? null],
      );
      auditAction = 'account.reactivated';
      auditDetails = {
        previousStatus: target.account_status,
        ...(input.reason ? { reason: input.reason } : {}),
      };
    }

    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
       VALUES ($1, $2, 'player', $3, $4::jsonb)`,
      [adminId, auditAction, playerId, JSON.stringify(auditDetails)],
    );

    const refreshed = await client.query<{
      id: string;
      username: string;
      email: string;
      role: 'player' | 'admin';
      account_status: AccountStatus;
      account_visibility: 'public' | 'private';
      level: number;
      experience: number;
      practiced_sport: string | null;
      activities_count: string;
      open_reports_count: string;
      blocks_received_count: string;
      warnings_count: string;
      suspended_until: Date | null;
      moderation_note: string | null;
      created_at: Date;
    }>(
      `SELECT
         p.id,
         p.username,
         p.email::text AS email,
         p.role,
         p.account_status,
         p.account_visibility,
         p.level,
         p.experience,
         p.practiced_sport,
         (SELECT COUNT(*)::bigint FROM activities a WHERE a.player_id = p.id) AS activities_count,
         (SELECT COUNT(*)::bigint FROM player_reports pr WHERE pr.reported_id = p.id AND pr.status = 'open') AS open_reports_count,
         (SELECT COUNT(*)::bigint FROM player_blocks pb WHERE pb.blocked_id = p.id) AS blocks_received_count,
         (SELECT COUNT(*)::bigint FROM player_warnings pw WHERE pw.player_id = p.id) AS warnings_count,
         p.suspended_until,
         p.moderation_note,
         p.created_at
       FROM players p
       WHERE p.id = $1`,
      [playerId],
    );

    await client.query('COMMIT');
    const row = refreshed.rows[0];
    return {
      outcome: 'ok',
      account: {
        id: row.id,
        username: row.username,
        email: row.email,
        role: row.role,
        accountStatus: row.account_status,
        accountVisibility: row.account_visibility,
        level: Number(row.level),
        experience: Number(row.experience),
        practicedSport: row.practiced_sport,
        activitiesCount: Number(row.activities_count),
        openReportsCount: Number(row.open_reports_count),
        blocksReceivedCount: Number(row.blocks_received_count),
        warningsCount: Number(row.warnings_count),
        suspendedUntil: row.suspended_until ? toIsoString(row.suspended_until) : null,
        moderationNote: row.moderation_note,
        createdAt: toIsoString(row.created_at),
      },
    };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}
