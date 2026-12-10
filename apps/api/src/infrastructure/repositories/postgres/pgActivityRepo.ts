import type { Pool } from 'pg';
import type {
  Activity,
  ActivityListItem,
  ActivitySummary,
  ActivityType,
  CoordinatePair,
  ExternalActivityRef,
  ExternalActivitySource,
} from '../../../core/entities/activity.js';
import { isSimulatedRecording, type ActivityRecording } from '../../../core/entities/activityRecording.js';
import {
  DuplicateActivityError,
  type IActivityRepository,
  type PersistActivity,
} from '../../../core/ports/activityRepository.js';
import type { PrivacyRadiusMeters } from '../../../core/services/activitySeries.js';
import {
  ACTIVE_DAY_MIN_MINUTES,
  levelForExperience,
  XP_TIME_ZONE,
  type ActivityXp,
  type XpContext,
} from '../../../core/services/xpRules.js';
import { isUuid, uniqueViolation } from './pgErrors.js';
import { PgPlayerRepository } from './pgPlayerRepo.js';

interface ActivityRow {
  id: string;
  player_id: string;
  activity_type: ActivityType;
  started_at: Date;
  ended_at: Date;
  distance_meters: number;
  duration_seconds: number;
  elevation_gain_meters: number;
  track: string | null;
  recording: ActivityRecording | null;
  external_source: ExternalActivitySource | null;
  external_id: string | null;
  external_device: string | null;
  xp_earned: number;
  privacy_radius_meters: number;
  created_at: Date;
}

function activityColumns(recording: 'recording' | 'NULL AS recording'): string {
  return `id, player_id, activity_type, started_at, ended_at, distance_meters,
  duration_seconds, elevation_gain_meters, ST_AsGeoJSON(track) AS track, ${recording},
  external_source, external_id, external_device, xp_earned, privacy_radius_meters, created_at`;
}

const COLUMNS = activityColumns('recording');

/** Une liste garde le tracé (vignettes) et laisse l'enregistrement brut au détail. */
const LIST_COLUMNS = activityColumns('NULL AS recording');

/** Un LineString PostGIS exige au moins deux points ; sinon pas de tracé. */
export function toLineStringGeoJson(coordinates: CoordinatePair[]): string | null {
  if (coordinates.length < 2) return null;
  return JSON.stringify({ type: 'LineString', coordinates });
}

function parseTrack(geoJson: string | null): CoordinatePair[] {
  if (!geoJson) return [];
  const parsed = JSON.parse(geoJson) as { coordinates?: number[][] };
  return (parsed.coordinates ?? []).map(([lng, lat]) => [lng, lat] as CoordinatePair);
}

function toActivity(row: ActivityRow): Activity {
  return {
    id: row.id,
    playerId: row.player_id,
    activityType: row.activity_type,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    distanceMeters: row.distance_meters,
    durationSeconds: row.duration_seconds,
    elevationGainMeters: row.elevation_gain_meters,
    coordinates: parseTrack(row.track),
    ...(row.recording ? { recording: row.recording } : {}),
    ...(row.external_source && row.external_id
      ? {
          external: {
            source: row.external_source,
            id: row.external_id,
            ...(row.external_device ? { deviceName: row.external_device } : {}),
          },
        }
      : {}),
    xpEarned: row.xp_earned,
    privacyRadiusMeters: row.privacy_radius_meters,
    createdAt: row.created_at,
  };
}

export class PgActivityRepository implements IActivityRepository {
  constructor(private readonly pool: Pool) {}

  async create(activity: Activity): Promise<Activity> {
    try {
      return await this.insert(this.pool, activity);
    } catch (error) {
      return this.rethrowInsertError(activity, error);
    }
  }

  createWithExperience: PersistActivity = async (activity, award) => {
    try {
      const client = await this.pool.connect();
      let discardClient = false;
      try {
        await client.query('BEGIN');
        const xp = award(await this.xpContext(client, activity));
        const saved = await this.insert(client, activity, xp);
        const player = await new PgPlayerRepository(client).addExperience(
          activity.playerId,
          xp.xpEarned,
        );
        await client.query('COMMIT');
        return { activity: saved, player };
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
    } catch (error) {
      // Le conflit éventuel se résout après la fin de la transaction et la libération du client.
      return this.rethrowInsertError(activity, error);
    }
  };

  /**
   * État du joueur pour le barème d'XP, lu joueur verrouillé : deux envois simultanés
   * sont traités l'un après l'autre (niveau, jours actifs et bonus de la semaine).
   */
  private async xpContext(db: Pick<Pool, 'query'>, activity: Activity): Promise<XpContext> {
    const { rows: players } = await db.query<{ experience: number }>(
      'SELECT experience FROM players WHERE id = $1 FOR UPDATE',
      [activity.playerId],
    );
    if (!players[0]) throw new Error('Joueur introuvable.');
    // Jour et semaine (lundi → dimanche) de la sortie, à l'heure française.
    const { rows } = await db.query<{
      active_days: string;
      day_active: boolean;
      bonus_granted: boolean;
    }>(
      `WITH bounds AS (
         SELECT date_trunc('week', $2::timestamptz AT TIME ZONE $3::text) AS week_start,
                ($2::timestamptz AT TIME ZONE $3::text)::date AS day
       )
       SELECT
         COUNT(DISTINCT (a.started_at AT TIME ZONE $3::text)::date) FILTER (
           WHERE a.xp_minutes >= $4::numeric) AS active_days,
         COALESCE(BOOL_OR((a.started_at AT TIME ZONE $3::text)::date = b.day
           AND a.xp_minutes >= $4::numeric), FALSE) AS day_active,
         COALESCE(BOOL_OR(a.xp_weekly_bonus), FALSE) AS bonus_granted
       FROM bounds b
       LEFT JOIN activities a
         ON a.player_id = $1
        AND a.started_at >= b.week_start AT TIME ZONE $3::text
        AND a.started_at < (b.week_start + INTERVAL '7 days') AT TIME ZONE $3::text
       GROUP BY b.day`,
      [activity.playerId, activity.startedAt, XP_TIME_ZONE, ACTIVE_DAY_MIN_MINUTES],
    );
    const week = rows[0];
    return {
      playerLevel: levelForExperience(players[0].experience),
      activeDaysThisWeek: Number(week?.active_days ?? 0),
      dayAlreadyActive: week?.day_active ?? false,
      weeklyBonusGranted: week?.bonus_granted ?? false,
    };
  }

  private async insert(
    db: Pick<Pool, 'query'>,
    activity: Activity,
    xp?: ActivityXp,
  ): Promise<Activity> {
    const { rows } = await db.query<ActivityRow>(
      `INSERT INTO activities (
         id, player_id, activity_type, started_at, ended_at, distance_meters,
         duration_seconds, elevation_gain_meters, track, recording,
         external_source, external_id, external_device, created_at,
         xp_earned, xp_minutes, xp_weekly_bonus, privacy_radius_meters, is_simulated)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
         CASE WHEN $9::text IS NULL THEN NULL
              ELSE ST_SetSRID(ST_GeomFromGeoJSON($9::text), 4326) END,
         $10::jsonb, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       RETURNING ${COLUMNS}`,
      [
        activity.id,
        activity.playerId,
        activity.activityType,
        activity.startedAt,
        activity.endedAt,
        // Colonnes INTEGER : on arrondit au mètre / à la seconde.
        Math.round(activity.distanceMeters),
        Math.round(activity.durationSeconds),
        Math.round(activity.elevationGainMeters),
        toLineStringGeoJson(activity.coordinates),
        activity.recording ? JSON.stringify(activity.recording) : null,
        activity.external?.source ?? null,
        activity.external?.id ?? null,
        activity.external?.deviceName ?? null,
        activity.createdAt,
        xp?.xpEarned ?? 0,
        xp?.creditedMinutes ?? 0,
        xp?.weeklyBonus ?? false,
        activity.privacyRadiusMeters,
        // Sortie du simulateur GPS : écartée des duels (#199).
        isSimulatedRecording(activity.recording),
      ],
    );
    return toActivity(rows[0]);
  }

  private async rethrowInsertError(activity: Activity, error: unknown): Promise<never> {
    if (activity.external && uniqueViolation(error) === 'activities_external_ref_uniq') {
      const existing = await this.findByExternalRef(activity.playerId, activity.external);
      throw new DuplicateActivityError(existing?.id ?? '');
    }
    throw error;
  }

  async findById(id: string): Promise<Activity | null> {
    if (!isUuid(id)) return null;
    const { rows } = await this.pool.query<ActivityRow>(
      `SELECT ${COLUMNS} FROM activities WHERE id = $1`,
      [id],
    );
    return rows[0] ? toActivity(rows[0]) : null;
  }

  async updatePrivacyRadius(
    playerId: string,
    activityId: string,
    radiusMeters: PrivacyRadiusMeters,
  ): Promise<boolean> {
    if (!isUuid(playerId) || !isUuid(activityId)) return false;
    // La propriété est vérifiée par le WHERE de l'écriture elle-même : rien entre lecture et écriture.
    const { rowCount } = await this.pool.query(
      `UPDATE activities SET privacy_radius_meters = $3
        WHERE id = $1 AND player_id = $2`,
      [activityId, playerId, radiusMeters],
    );
    return (rowCount ?? 0) > 0;
  }

  async findByPlayerId(playerId: string, limit = 20): Promise<ActivityListItem[]> {
    if (!isUuid(playerId)) return [];
    const { rows } = await this.pool.query<ActivityRow>(
      `SELECT ${LIST_COLUMNS} FROM activities
        WHERE player_id = $1
        ORDER BY started_at DESC, created_at DESC
        LIMIT $2`,
      [playerId, limit],
    );
    return rows.map(toActivity);
  }

  async findSummariesBetween(
    playerId: string,
    from: Date,
    to: Date,
    limit: number,
  ): Promise<ActivitySummary[]> {
    if (!isUuid(playerId)) return [];
    // Ni tracé ni enregistrement : ce sont les colonnes lourdes, inutiles aux totaux.
    const { rows } = await this.pool.query<ActivityRow>(
      `SELECT id, player_id, activity_type, started_at, ended_at, distance_meters,
              duration_seconds, elevation_gain_meters, NULL AS track, NULL AS recording,
              external_source, external_id, external_device, xp_earned, privacy_radius_meters,
              created_at
         FROM activities
        WHERE player_id = $1 AND started_at >= $2 AND started_at < $3
        ORDER BY started_at DESC, created_at DESC
        LIMIT $4`,
      [playerId, from, to, limit],
    );
    return rows.map((row) => {
      const { coordinates: _coordinates, recording: _recording, ...summary } =
        toActivity(row);
      return summary;
    });
  }

  async findByExternalRef(
    playerId: string,
    ref: ExternalActivityRef,
  ): Promise<Activity | null> {
    if (!isUuid(playerId)) return null;
    const { rows } = await this.pool.query<ActivityRow>(
      `SELECT ${COLUMNS} FROM activities
        WHERE player_id = $1 AND external_source = $2 AND external_id = $3`,
      [playerId, ref.source, ref.id],
    );
    return rows[0] ? toActivity(rows[0]) : null;
  }
}
