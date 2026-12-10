import type { Pool } from 'pg';
import type { AdminAuditLogItem, AdminAuditTargetType } from '../../../../core/ports/adminRepository.js';
import { isUuid } from '../pgErrors.js';
import { toIsoString } from './shared.js';

// Contrôle d'accès administrateur et journal d'audit.

export async function isAdmin(pool: Pool, playerId: string): Promise<boolean> {
  if (!isUuid(playerId)) return false;
  const { rowCount } = await pool.query(
    `SELECT 1
       FROM players
      WHERE id = $1
        AND role = 'admin'
        AND account_status = 'active'`,
    [playerId],
  );
  return (rowCount ?? 0) > 0;
}

export async function listAuditLogs(pool: Pool, limit: number): Promise<AdminAuditLogItem[]> {
  const { rows } = await pool.query<{
    id: string;
    admin_id: string;
    admin_username: string;
    action: string;
    target_type: AdminAuditTargetType;
    target_id: string;
    details: Record<string, unknown>;
    created_at: Date;
  }>(
    `SELECT
       l.id,
       l.admin_id,
       p.username AS admin_username,
       l.action,
       l.target_type,
       l.target_id,
       l.details,
       l.created_at
     FROM admin_audit_logs l
     JOIN players p ON p.id = l.admin_id
     ORDER BY l.created_at DESC
     LIMIT $1`,
    [limit],
  );
  return rows.map((row) => ({
    id: row.id,
    adminId: row.admin_id,
    adminUsername: row.admin_username,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    details: row.details ?? {},
    createdAt: toIsoString(row.created_at),
  }));
}
