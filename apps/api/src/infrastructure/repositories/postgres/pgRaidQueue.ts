import type { Pool } from 'pg';
import type { RaidBatch, RaidBatchReceipt } from '../../../core/ports/raidRepository.js';
import { hashRaidBatch } from './pgLiveRaids.js';

export type RaidJobStatus =
  | { batchId: string; status: 'pending' }
  | { batchId: string; status: 'confirmed'; receipt: RaidBatchReceipt }
  | { batchId: string; status: 'rejected'; reason: string };

interface RaidJob {
  id: string;
  player_id: string;
  payload: RaidBatch | null;
  received_at: Date;
  payload_hash: string;
  receipt: Exclude<RaidJobStatus, { status: 'pending' }> | null;
}

function status(job: RaidJob): RaidJobStatus {
  return job.receipt ?? { batchId: job.id, status: 'pending' };
}

export class PgRaidQueue {
  constructor(private readonly pool: Pool) {}

  async accept(playerId: string, batch: RaidBatch): Promise<RaidJobStatus | null> {
    const db = await this.pool.connect();
    const key = [playerId, batch.recordingId, batch.sequence];
    const hash = hashRaidBatch(batch);
    try {
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${playerId}:${batch.recordingId}`]);
      const { rows: [job] } = await db.query<RaidJob>(
        'SELECT * FROM raid_jobs WHERE player_id=$1 AND recording_id=$2 AND sequence=$3', key);
      if (job) return job.payload_hash === hash ? status(job) : null;
      const { rows: [old] } = await db.query<{ payload_hash: string; raid_receipt: RaidBatchReceipt }>(
        `SELECT payload_hash, receipt->'receipt' AS raid_receipt FROM raid_batches
         WHERE player_id=$1 AND recording_id=$2 AND sequence=$3`, key);
      if (old && old.payload_hash !== hash) return null;
      const { rows: [prior] } = await db.query<{ sport: string }>(`
        SELECT sport FROM raid_jobs WHERE player_id=$1 AND recording_id=$2 AND sequence=$3::int-1
        UNION ALL
        SELECT r.sport FROM raid_recordings r JOIN raid_batches b USING (player_id, recording_id)
        WHERE r.player_id=$1 AND r.recording_id=$2 AND b.sequence=$3::int-1
        LIMIT 1`, key);
      if (!old && batch.sequence > 0 && prior?.sport !== batch.sport) return null;
      const { rows: [added] } = await db.query<RaidJob>(`
        INSERT INTO raid_jobs (player_id, recording_id, sequence, sport, payload_hash, payload)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [...key, batch.sport, hash, old ? null : batch]);
      if (old) {
        added.receipt = { batchId: added.id, status: 'confirmed', receipt: old.raid_receipt };
        await db.query('UPDATE raid_jobs SET receipt=$2 WHERE id=$1', [added.id, added.receipt]);
      }
      await db.query('COMMIT');
      return status(added);
    } finally {
      try { await db.query('ROLLBACK'); } finally { db.release(); }
    }
  }

  async get(playerId: string, id: string): Promise<RaidJobStatus | null> {
    const { rows: [job] } = await this.pool.query<RaidJob>(
      'SELECT * FROM raid_jobs WHERE id=$1 AND player_id=$2', [id, playerId]);
    return job ? status(job) : null;
  }

  async claim(): Promise<string[]> {
    const { rows } = await this.pool.query<{ id: string }>(`
      WITH ready AS (
        SELECT j.id FROM raid_jobs j
        WHERE j.receipt IS NULL AND j.failed_attempts < 8 AND j.publish_after <= now()
          AND (j.sequence = 0 OR EXISTS (
            SELECT 1 FROM raid_batches b WHERE b.player_id=j.player_id
              AND b.recording_id=j.recording_id AND b.sequence=j.sequence-1
          ))
        ORDER BY j.publish_after, j.id LIMIT 16 FOR UPDATE SKIP LOCKED
      )
      UPDATE raid_jobs j SET publish_after=now()+interval '10 seconds'
      FROM ready WHERE j.id=ready.id RETURNING j.id
    `);
    return rows.map(({ id }) => id);
  }

  async process(id: string, confirm: (playerId: string, batch: RaidBatch, receivedAt: Date) => Promise<RaidBatchReceipt | null>): Promise<void> {
    const { rows: [job] } = await this.pool.query<RaidJob>('SELECT * FROM raid_jobs WHERE id=$1', [id]);
    if (!job?.payload || job.receipt) return;
    const receipt = await confirm(job.player_id, job.payload, job.received_at);
    if (!receipt) throw new Error('Le lot de raid ne peut pas encore être confirmé');
    await this.pool.query(
      'UPDATE raid_jobs SET payload=NULL, receipt=$2, last_error=NULL WHERE id=$1 AND receipt IS NULL',
      [id, { batchId: id, status: 'confirmed', receipt } satisfies RaidJobStatus]);
  }

  async retry(id: string, error: unknown): Promise<void> {
    await this.pool.query(`UPDATE raid_jobs SET
      failed_attempts=failed_attempts+1, last_error=$2,
      publish_after=now()+make_interval(secs => LEAST(120, 2 ^ LEAST(failed_attempts, 7)))
      WHERE id=$1 AND receipt IS NULL`, [id, error instanceof Error ? error.name : 'WorkerError']);
  }
}
