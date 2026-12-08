import type { Pool } from 'pg';
import type {
  OfficerPrivacyRequest, PrivacyDecision, PrivacyKind, PrivacyRepository, PrivacyRequest,
} from '../../../core/ports/privacyRepository.js';

const requestColumns = `
  r.id, r.kind, r.detail, r.status, r.supplement,
  r.created_at AS "createdAt", r.due_at AS "dueAt", r.response,
  CASE WHEN r.export_expires_at > now() THEN r.export_expires_at END AS "exportExpiresAt"
`;

export class PgPrivacyRepository implements PrivacyRepository {
  constructor(private readonly pool: Pool) {}

  async listMine(playerId: string): Promise<PrivacyRequest[]> {
    const result = await this.pool.query<PrivacyRequest>(
      `SELECT ${requestColumns} FROM privacy_requests r
       WHERE player_id = $1 ORDER BY created_at DESC LIMIT 100`, [playerId],
    );
    return result.rows;
  }

  async submit(
    playerId: string, kind: PrivacyKind, detail: string, confirmationHash: string | null,
  ): ReturnType<PrivacyRepository['submit']> {
    const result = await this.pool.query<{ status: PrivacyRequest['status'] }>(
      `INSERT INTO privacy_requests (player_id, kind, detail, status, confirmation_hash, confirmation_expires_at)
       VALUES ($1, $2, $3, CASE WHEN $4::text IS NULL THEN 'received' ELSE 'awaiting_confirmation' END,
         $4, CASE WHEN $4 IS NOT NULL THEN now() + interval '30 minutes' END)
       ON CONFLICT (player_id, kind) WHERE closed_at IS NULL
       DO UPDATE SET confirmation_hash = EXCLUDED.confirmation_hash,
          confirmation_expires_at = EXCLUDED.confirmation_expires_at
       WHERE privacy_requests.status = 'awaiting_confirmation'
         AND privacy_requests.confirmation_expires_at < now()
       RETURNING status`, [playerId, kind, detail, confirmationHash],
    );
    if (!result.rows.length) return 'already_open' as const;
    return result.rows[0].status === 'awaiting_confirmation' ? 'confirmation_pending' : 'created';
  }

  async confirm(playerId: string, hash: string): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE privacy_requests
       SET status = 'received', confirmation_hash = NULL, confirmation_expires_at = NULL
       WHERE player_id = $1 AND status = 'awaiting_confirmation'
         AND confirmation_hash = $2 AND confirmation_expires_at > now()`, [playerId, hash],
    );
    return result.rowCount === 1;
  }

  async addSupplement(playerId: string, id: string, message: string): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE privacy_requests SET supplement = $3, status = 'received'
       WHERE player_id = $1 AND id = $2 AND status = 'needs_information'`, [playerId, id, message],
    );
    return result.rowCount === 1;
  }

  async readExport(playerId: string, id: string): Promise<string | null> {
    const result = await this.pool.query<{ data: string }>(
      `SELECT exported_json::text AS data FROM privacy_requests
       WHERE id = $2 AND player_id = $1 AND export_expires_at > now()`, [playerId, id],
    );
    return result.rows[0]?.data ?? null;
  }

  async listForOfficer(actorId: string): Promise<OfficerPrivacyRequest[] | null> {
    const result = await this.pool.query<{ requests: OfficerPrivacyRequest[] }>(
      `SELECT ARRAY(
         SELECT row_to_json(request) FROM (
           SELECT ${requestColumns}, r.player_id AS "playerId", p.username
           FROM privacy_requests r JOIN players p ON p.id = r.player_id
           WHERE r.status <> 'awaiting_confirmation' AND r.closed_at IS NULL
           ORDER BY r.due_at, r.id LIMIT 100
         ) request
       ) AS requests
       FROM privacy_officers o JOIN players officer ON officer.id = o.player_id
       WHERE o.player_id = $1 AND officer.role = 'admin'`, [actorId],
    );
    return result.rows[0]?.requests ?? null;
  }

  async respond(
    actorId: string, id: string, decision: PrivacyDecision, response: string, exportedJson: string | null,
  ): ReturnType<PrivacyRepository['respond']> {
    const result = await this.pool.query<{ permitted: boolean; saved: boolean }>(
      `WITH officer AS (
         SELECT o.player_id FROM privacy_officers o JOIN players p ON p.id = o.player_id
         WHERE o.player_id = $1 AND p.role = 'admin' FOR KEY SHARE OF o
       ), changed AS (
         UPDATE privacy_requests r
         SET status = $3, response = $4,
             exported_json = $5::jsonb,
             export_expires_at = CASE WHEN $5::jsonb IS NOT NULL THEN now() + interval '7 days' END,
             due_at = CASE WHEN $3 = 'extended'
               THEN (((created_at AT TIME ZONE 'UTC') + interval '3 months') AT TIME ZONE 'UTC')
               ELSE due_at END,
             closed_at = CASE WHEN $3 IN ('completed', 'refused') THEN now() ELSE NULL END
         WHERE id = $2 AND EXISTS (SELECT 1 FROM officer) AND closed_at IS NULL
           AND status NOT IN ('awaiting_confirmation', 'erasing')
           AND (kind <> 'erasure' OR $3 <> 'completed')
           AND ($3 <> 'erasing' OR (kind = 'erasure' AND player_id <> $1))
           AND ($5::jsonb IS NULL OR (kind IN ('access', 'portability') AND $3 = 'completed'))
           AND ($3 <> 'extended' OR (
             due_at >= now() AND due_at = (((created_at AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC')
           ))
         RETURNING id, player_id
       ), locked_account AS (
         UPDATE players p SET account_status = 'banned', suspended_until = NULL,
             privacy_erasure_pending = TRUE
         FROM changed
         WHERE $3 = 'erasing' AND p.id = changed.player_id
         RETURNING p.id, p.email
       ), queued AS (
         INSERT INTO privacy_erasure_jobs (request_id, email)
         SELECT changed.id, locked_account.email FROM changed
         JOIN locked_account ON locked_account.id = changed.player_id
       ), event AS (
         INSERT INTO privacy_request_decisions (request_id, officer_id, decision)
         SELECT id, $1, $3 FROM changed RETURNING id
       )
       SELECT EXISTS (SELECT 1 FROM officer) AS permitted, EXISTS (SELECT 1 FROM event) AS saved`,
      [actorId, id, decision, response, exportedJson],
    );
    if (!result.rows[0].permitted) return 'forbidden' as const;
    return result.rows[0].saved ? 'saved' : 'unavailable';
  }

  async purgeExpiredData(retentionDays: number): Promise<void> {
    await this.pool.query(
      `UPDATE privacy_requests SET exported_json = NULL, export_expires_at = NULL
       WHERE export_expires_at <= now()`,
    );
    await this.pool.query(
      `DELETE FROM privacy_requests r WHERE
       (r.closed_at <= now() - make_interval(days => $1) OR
        (r.status = 'awaiting_confirmation' AND r.created_at <= now() - make_interval(days => $1)))
       AND NOT EXISTS (SELECT 1 FROM privacy_erasure_jobs j WHERE j.request_id = r.id)`, [retentionDays],
    );
  }
}
