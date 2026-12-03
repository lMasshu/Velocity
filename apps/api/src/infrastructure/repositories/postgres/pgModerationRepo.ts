import type { Pool } from 'pg';
import type { PublicPlayer } from '../../../core/entities/player.js';
import type {
  IModerationRepository,
  NewPlayerReport,
} from '../../../core/ports/moderationRepository.js';
import { isUuid } from './pgErrors.js';
import { PUBLIC_COLUMNS, toPublicPlayer, type PublicPlayerRow } from './pgSocialRepo.js';

export class PgModerationRepository implements IModerationRepository {
  constructor(private readonly pool: Pool) {}

  async block(blockerId: string, blockedId: string): Promise<void> {
    const client = await this.pool.connect();
    let discardClient = false;
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO player_blocks (blocker_id, blocked_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [blockerId, blockedId],
      );
      // Plus aucun lien : ni l'un ni l'autre ne se suivent après un blocage.
      await client.query(
        `DELETE FROM follows
          WHERE (follower_id = $1 AND followed_id = $2)
             OR (follower_id = $2 AND followed_id = $1)`,
        [blockerId, blockedId],
      );
      await client.query('COMMIT');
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

  async unblock(blockerId: string, blockedId: string): Promise<boolean> {
    if (!isUuid(blockerId) || !isUuid(blockedId)) return false;
    const { rowCount } = await this.pool.query(
      'DELETE FROM player_blocks WHERE blocker_id = $1 AND blocked_id = $2',
      [blockerId, blockedId],
    );
    return (rowCount ?? 0) > 0;
  }

  async listBlocked(blockerId: string): Promise<PublicPlayer[]> {
    if (!isUuid(blockerId)) return [];
    const { rows } = await this.pool.query<PublicPlayerRow>(
      `SELECT ${PUBLIC_COLUMNS}
         FROM player_blocks b JOIN players p ON p.id = b.blocked_id
        WHERE b.blocker_id = $1
        ORDER BY b.created_at DESC, p.username`,
      [blockerId],
    );
    return rows.map(toPublicPlayer);
  }

  async hiddenPlayerIds(playerId: string): Promise<string[]> {
    if (!isUuid(playerId)) return [];
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT blocked_id AS id FROM player_blocks WHERE blocker_id = $1
       UNION
       SELECT blocker_id AS id FROM player_blocks WHERE blocked_id = $1`,
      [playerId],
    );
    return rows.map((row) => row.id);
  }

  async report(report: NewPlayerReport): Promise<void> {
    await this.pool.query(
      `INSERT INTO player_reports (reporter_id, reported_id, reason, message)
       VALUES ($1, $2, $3, $4)`,
      [report.reporterId, report.reportedId, report.reason, report.message],
    );
  }
}
