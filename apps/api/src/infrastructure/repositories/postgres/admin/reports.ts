import type { Pool } from 'pg';
import type {
  AccountStatus,
  AdminReportItem,
  ReportReason,
  ReportStatus,
} from '../../../../core/ports/adminRepository.js';
import { isUuid } from '../pgErrors.js';
import { toIsoString } from './shared.js';

// Signalements : liste et traitement par la modération.

export async function listReports(
  pool: Pool,
  filters: {
    status?: ReportStatus;
    reason?: ReportReason;
    limit: number;
  },
): Promise<AdminReportItem[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.status) {
    params.push(filters.status);
    conditions.push(`r.status = $${params.length}`);
  }
  if (filters.reason) {
    params.push(filters.reason);
    conditions.push(`r.reason = $${params.length}`);
  }
  params.push(filters.limit);
  const limitParam = `$${params.length}`;
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const { rows } = await pool.query<{
    id: string;
    reason: ReportReason;
    message: string | null;
    status: ReportStatus;
    created_at: Date;
    reporter_id: string;
    reporter_username: string;
    reported_id: string;
    reported_username: string;
    reported_level: number;
    reported_status: AccountStatus;
    open_reports_count: string;
    blocks_received_count: string;
  }>(
    `SELECT
       r.id,
       r.reason,
       r.message,
       r.status,
       r.created_at,
       rep.id AS reporter_id,
       rep.username AS reporter_username,
       tgt.id AS reported_id,
       tgt.username AS reported_username,
       tgt.level AS reported_level,
       tgt.account_status AS reported_status,
       (SELECT COUNT(*)::bigint FROM player_reports pr WHERE pr.reported_id = tgt.id AND pr.status = 'open') AS open_reports_count,
       (SELECT COUNT(*)::bigint FROM player_blocks pb WHERE pb.blocked_id = tgt.id) AS blocks_received_count
     FROM player_reports r
     JOIN players rep ON rep.id = r.reporter_id
     JOIN players tgt ON tgt.id = r.reported_id
     ${whereClause}
     ORDER BY (r.status = 'open') DESC, r.created_at DESC
     LIMIT ${limitParam}`,
    params,
  );

  return rows.map((row) => ({
    id: row.id,
    reason: row.reason,
    message: row.message,
    status: row.status,
    createdAt: toIsoString(row.created_at),
    reporter: {
      id: row.reporter_id,
      username: row.reporter_username,
    },
    reported: {
      id: row.reported_id,
      username: row.reported_username,
      level: Number(row.reported_level),
      accountStatus: row.reported_status,
      openReportsCount: Number(row.open_reports_count),
      blocksReceivedCount: Number(row.blocks_received_count),
    },
  }));
}

export async function updateReportStatus(
  pool: Pool,
  reportId: string,
  status: ReportStatus,
  adminId: string,
  note?: string,
): Promise<boolean> {
  if (!isUuid(reportId) || !isUuid(adminId)) return false;

  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    const previous = await client.query<{ status: ReportStatus }>(
      `SELECT status FROM player_reports WHERE id = $1 FOR UPDATE`,
      [reportId],
    );
    if (previous.rowCount === 0) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query(
      `UPDATE player_reports SET status = $2 WHERE id = $1`,
      [reportId, status],
    );
    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
       VALUES ($1, 'report.status_updated', 'report', $2, $3::jsonb)`,
      [
        adminId,
        reportId,
        JSON.stringify({
          previousStatus: previous.rows[0].status,
          newStatus: status,
          ...(note ? { note } : {}),
        }),
      ],
    );
    await client.query('COMMIT');
    return true;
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
