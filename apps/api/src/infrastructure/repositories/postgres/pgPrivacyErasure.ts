import type { Pool, PoolClient } from 'pg';
import type { PgTeamRepository } from './pgTeamRepo.js';
import { LIBRARY_ROUTE_ASSIGN_LOCK } from './pgRouteLibraryRepo.js';
import type { PgErasureJournal } from './pgErasureJournal.js';

interface ErasureReceipt {
  id: string;
  email: string;
}

export class PgPrivacyErasure {
  constructor(
    private readonly pool: Pool,
    private readonly teams: Pick<PgTeamRepository, 'leave'>,
    private readonly journal: Pick<PgErasureJournal, 'record'>,
    private readonly sendReceipt: (email: string, id: string) => Promise<void>,
  ) {}

  async tick(): Promise<void> {
    try {
      await this.eraseOne();
    } finally {
      await this.deliverOne();
    }
  }

  private async eraseOne(): Promise<void> {
    // Réserver avant de travailler : un arrêt ou un échec rend le lot rejouable
    // et un premier lot en échec ne bloque pas les suivants.
    const claimed = await this.pool.query<{ id: string; playerId: string }>(
      `WITH next AS (
         SELECT j.request_id, r.player_id FROM privacy_erasure_jobs j
         JOIN privacy_requests r ON r.id = j.request_id
         WHERE j.erased_at IS NULL AND j.retry_at <= now() AND r.player_id IS NOT NULL
         ORDER BY j.retry_at, j.request_id LIMIT 1 FOR UPDATE OF j SKIP LOCKED
       )
       UPDATE privacy_erasure_jobs j SET retry_at = now() + interval '5 minutes'
       FROM next WHERE j.request_id = next.request_id
       RETURNING j.request_id AS id, next.player_id AS "playerId"`,
    );
    const job = claimed.rows[0];
    if (!job) return;

    // Hors de la base applicative : l'approbation survit à la restauration d'un ancien instantané.
    await this.journal.record(job.playerId, job.id);
    await this.erase(job.playerId, job.id);
  }

  async replayOnRestoredDatabase(playerId: string, requestId: string): Promise<void> {
    await this.pool.query(
      `UPDATE players SET account_status = 'banned', suspended_until = NULL,
       privacy_erasure_pending = TRUE WHERE id = $1`, [playerId],
    );
    await this.erase(playerId);
    // L’envoi initial ne doit pas repartir après la remise en service d’une sauvegarde.
    await this.pool.query('DELETE FROM privacy_requests WHERE id = $1 AND player_id IS NULL', [requestId]);
  }

  private async erase(playerId: string, requestId?: string): Promise<void> {
    // Le dépôt Équipes garde les invariants de succession et de préparation des duels.
    await this.teams.leave({ playerId, at: new Date() });
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (requestId) {
        const current = await client.query(
          'SELECT 1 FROM privacy_erasure_jobs WHERE request_id = $1 AND erased_at IS NULL FOR UPDATE', [requestId],
        );
        if (!current.rowCount) {
          await client.query('ROLLBACK');
          return;
        }
      }
      await client.query(`SELECT pg_advisory_xact_lock(${LIBRARY_ROUTE_ASSIGN_LOCK})`);
      const routes = await this.removeFoundingRoutes(client, playerId);
      await client.query('DELETE FROM raid_reward_receipts WHERE player_id = $1', [playerId]);
      await client.query('DELETE FROM player_warnings WHERE admin_id = $1', [playerId]);
      await client.query(
        `DELETE FROM admin_audit_logs
         WHERE admin_id = $1 OR (target_type = 'player' AND target_id = $1)
            OR (target_type = 'route' AND details->>'publisherId' = $1::text)`, [playerId],
      );
      await client.query(
        'DELETE FROM privacy_requests WHERE player_id = $1 AND id IS DISTINCT FROM $2::uuid',
        [playerId, requestId ?? null],
      );
      // Discussions dont il est le dernier membre : supprimées comme à son départ (leave), sinon
      // elles resteraient sans membre, avec les messages des anciens membres que plus personne ne lit.
      await client.query(
        `DELETE FROM group_chats g
          WHERE EXISTS (SELECT 1 FROM group_chat_members m WHERE m.group_id = g.id AND m.player_id = $1)
            AND NOT EXISTS (SELECT 1 FROM group_chat_members m WHERE m.group_id = g.id AND m.player_id <> $1)`,
        [playerId],
      );
      const deleted = await client.query(
        'DELETE FROM players WHERE id = $1 AND privacy_erasure_pending', [playerId],
      );
      if (requestId && deleted.rowCount !== 1) throw new Error('Compte en cours d’effacement introuvable.');
      await this.refreshRoutes(client, routes);
      if (requestId) {
        await client.query(
          `UPDATE privacy_requests
           SET status = 'completed', closed_at = now(), detail = '', supplement = NULL, response = NULL
           WHERE id = $1`, [requestId],
        );
        await client.query(
          'UPDATE privacy_erasure_jobs SET erased_at = now(), retry_at = now() WHERE request_id = $1', [requestId],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async removeFoundingRoutes(client: PoolClient, playerId: string): Promise<string[]> {
    const affected = await client.query<{ route_id: string }>(
      `SELECT DISTINCT c.route_id FROM library_route_completions c
       JOIN activities a ON a.id = c.activity_id WHERE a.player_id = $1`, [playerId],
    );
    const ids = affected.rows.map((row) => row.route_id);
    // Le premier rattachement et la route reçoivent le même now() (transaction).
    // Si l'origine n'est plus prouvable, ne pas republier le tracé historique.
    await client.query(
      `DELETE FROM library_routes r WHERE r.id = ANY($2::uuid[]) AND NOT EXISTS (
         SELECT 1 FROM library_route_completions c JOIN activities a ON a.id = c.activity_id
         WHERE c.route_id = r.id AND c.created_at = r.created_at AND a.player_id <> $1
       )`, [playerId, ids],
    );
    return ids;
  }

  private async refreshRoutes(client: PoolClient, ids: string[]): Promise<void> {
    await client.query(
      `DELETE FROM library_routes r WHERE r.id = ANY($1::uuid[]) AND (
         SELECT count(DISTINCT a.player_id) FROM library_route_completions c
         JOIN activities a ON a.id = c.activity_id WHERE c.route_id = r.id
       ) < 3`, [ids],
    );
    await client.query(
      `UPDATE library_routes r
       SET player_count = totals.players, completion_count = totals.completions,
           distance_meters = totals.distance, elevation_gain_meters = totals.elevation,
           median_duration_seconds = totals.duration
       FROM (
         SELECT c.route_id, count(DISTINCT a.player_id)::int AS players, count(*)::int AS completions,
                round(percentile_cont(0.5) WITHIN GROUP (ORDER BY a.distance_meters))::int AS distance,
                round(percentile_cont(0.5) WITHIN GROUP (ORDER BY a.elevation_gain_meters))::int AS elevation,
                round(percentile_cont(0.5) WITHIN GROUP (ORDER BY a.duration_seconds))::int AS duration
         FROM library_route_completions c JOIN activities a ON a.id = c.activity_id
         WHERE c.route_id = ANY($1::uuid[]) GROUP BY c.route_id
       ) totals WHERE r.id = totals.route_id`, [ids],
    );
  }

  private async deliverOne(): Promise<void> {
    const claimed = await this.pool.query<ErasureReceipt>(
      `WITH next AS (
         SELECT request_id FROM privacy_erasure_jobs
         WHERE erased_at IS NOT NULL AND retry_at <= now()
         ORDER BY retry_at, request_id LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       UPDATE privacy_erasure_jobs j SET retry_at = now() + interval '5 minutes'
       FROM next WHERE j.request_id = next.request_id RETURNING j.request_id AS id, j.email`,
    );
    const receipt = claimed.rows[0];
    if (!receipt) return;
    await this.sendReceipt(receipt.email, receipt.id);
    await this.pool.query('DELETE FROM privacy_erasure_jobs WHERE request_id = $1', [receipt.id]);
  }
}
