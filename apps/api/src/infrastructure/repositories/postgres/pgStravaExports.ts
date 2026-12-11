import type { Pool } from 'pg';
import { z } from 'zod';
import type { Activity } from '../../../core/entities/activity.js';
import type { IActivityRepository } from '../../../core/ports/activityRepository.js';
import type { StravaExports, StravaExportStatus } from '../../../core/ports/stravaExports.js';
import { activityGpx, STRAVA_SPORT_TYPES } from '../../../core/services/activityGpx.js';
import type { PgStravaConnection } from './pgStravaConnection.js';

type ExportRow = {
  activity_id: string;
  athlete_id: string;
  state: StravaExportStatus['state'];
  upload_id: string | null;
  strava_activity_id: string | null;
  lease: string;
};

const stravaId = z.union([z.string().regex(/^\d+$/), z.number().int().positive().transform(String)]);
const uploadStatus = z.object({
  id_str: stravaId.optional(),
  id: stravaId.optional(),
  activity_id: stravaId.nullish(),
  error: z.string().nullish(),
});
const upstreamUrl = 'https://www.strava.com/api/v3/uploads';

export class PgStravaExports implements StravaExports {
  constructor(
    private readonly pool: Pool,
    private readonly activities: IActivityRepository,
    private readonly connections: PgStravaConnection,
  ) {}

  async request(activity: Activity): Promise<StravaExportStatus> {
    await this.pool.query(
      `INSERT INTO strava_exports (activity_id, athlete_id, state)
       SELECT $1, athlete_id, 'queued' FROM strava_connections WHERE player_id = $2
       ON CONFLICT (activity_id, athlete_id) DO UPDATE
       SET state = 'queued', upload_id = NULL, next_attempt_at = now()
       WHERE strava_exports.state = 'failed'`,
      [activity.id, activity.playerId],
    );
    return this.status(activity);
  }

  async status(activity: Activity): Promise<StravaExportStatus> {
    const { rows } = await this.pool.query<Pick<ExportRow, 'state' | 'strava_activity_id'>>(
      `SELECT COALESCE(job.state, 'ready') AS state, job.strava_activity_id
       FROM strava_connections AS connection
       LEFT JOIN strava_exports AS job ON job.activity_id = $1 AND job.athlete_id = connection.athlete_id
       WHERE connection.player_id = $2`,
      [activity.id, activity.playerId],
    );
    const row = rows[0];
    if (!row) return { state: 'not-linked' };
    return row.strava_activity_id
      ? { state: row.state, activityId: row.strava_activity_id }
      : { state: row.state };
  }

  async tick(): Promise<void> {
    await this.pool.query(
      `UPDATE strava_exports SET state = 'unknown' WHERE state = 'sending' AND next_attempt_at <= now()`,
    );
    const { rows } = await this.pool.query<ExportRow>(
      `WITH candidate AS (
         SELECT activity_id, athlete_id FROM strava_exports
         WHERE state IN ('queued', 'processing') AND next_attempt_at <= now()
         ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       UPDATE strava_exports AS target
       SET next_attempt_at = now() + interval '45 seconds'
       FROM candidate
       WHERE target.activity_id = candidate.activity_id AND target.athlete_id = candidate.athlete_id
       RETURNING target.*, target.next_attempt_at::text AS lease`,
    );
    const row = rows[0];
    if (row) await this.process(row);
  }

  private async process(claimed: ExportRow): Promise<void> {
    let row = claimed;
    const activity = await this.activities.findById(row.activity_id);
    if (!activity) return;
    let token: string | null;
    try {
      token = await this.connections.accessToken(activity.playerId, row.athlete_id);
    } catch {
      // Aucun envoi de GPX n'a encore été tenté.
      return this.finish(row, row.upload_id ? 'processing' : 'queued', 30);
    }
    if (!token) return this.finish(row, row.upload_id ? 'processing' : 'failed', 60);
    const headers = { Authorization: `Bearer ${token}` };

    if (row.upload_id) {
      try {
        const response = await fetch(`${upstreamUrl}/${row.upload_id}`, {
          headers,
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) return this.finish(row, 'processing', 60);
        const status = uploadStatus.parse(await response.json());
        if (status.activity_id) return this.finish(row, 'published', 0, status.activity_id);
        if (status.error?.toLowerCase().includes('duplicate')) return this.finish(row, 'unknown');
        return this.finish(row, status.error ? 'failed' : 'processing', 2);
      } catch {
        return this.finish(row, 'processing', 30);
      }
    }

    const gpx = activityGpx(activity);
    if (!gpx) return this.finish(row, 'failed');
    const body = new FormData();
    body.set('file', new Blob([gpx], { type: 'application/gpx+xml' }), 'course.gpx');
    body.set('data_type', 'gpx');
    body.set('sport_type', STRAVA_SPORT_TYPES[activity.activityType]);
    body.set('external_id', `stride-quest-${activity.id}`);
    // Jusqu'ici, un redémarrage peut reprendre la demande sans risque de doublon.
    const { rows } = await this.pool.query<ExportRow>(
      `UPDATE strava_exports SET state = 'sending', next_attempt_at = now() + interval '45 seconds'
       WHERE activity_id = $1 AND athlete_id = $2 AND next_attempt_at = $3::timestamptz AND state = 'queued'
       RETURNING *, next_attempt_at::text AS lease`,
      [row.activity_id, row.athlete_id, row.lease],
    );
    if (!rows[0]) return;
    row = rows[0];
    try {
      const response = await fetch(upstreamUrl, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 429) return this.finish(row, 'queued', 60);
      if (response.status === 400) {
        const detail = await response.text();
        return this.finish(row, /duplicate|already exists/i.test(detail) ? 'unknown' : 'failed');
      }
      if (response.status === 401 || response.status === 403 || response.status === 413) {
        return this.finish(row, 'failed');
      }
      if (!response.ok) return this.finish(row, 'unknown');
      const status = uploadStatus.parse(await response.json());
      const uploadId = status.id_str ?? status.id;
      if (status.activity_id) return this.finish(row, 'published', 0, status.activity_id, uploadId);
      if (uploadId) return this.finish(row, 'processing', 2, null, uploadId);
      return this.finish(row, 'unknown');
    } catch {
      return this.finish(row, 'unknown');
    }
  }

  private async finish(
    row: ExportRow,
    state: StravaExportStatus['state'],
    seconds = 0,
    activityId: string | null = null,
    uploadId = row.upload_id,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE strava_exports
       SET state = $3, next_attempt_at = now() + $4 * interval '1 second',
           strava_activity_id = $5, upload_id = $6
       WHERE activity_id = $1 AND athlete_id = $2
         AND next_attempt_at = $7::timestamptz AND state = $8`,
      [row.activity_id, row.athlete_id, state, seconds, activityId, uploadId, row.lease, row.state],
    );
  }
}
