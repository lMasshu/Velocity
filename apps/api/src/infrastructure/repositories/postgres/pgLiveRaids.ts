import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import type { LiveRaidRepository, LiveRaidSummary, RaidBatch, RaidBatchReceipt, RaidSample, RaidSport } from '../../../core/ports/raidRepository.js';
import { scoreRaidPortion } from '../../../core/services/raidDamage.js';
import { combineRaidScopes, selectRaidPortions, type RaidZoneInterval } from '../../../core/services/raidTarget.js';
import { PgRaidCycles, raidGraceMs } from './pgRaidCycles.js';
import { notifyLevelRewards, notifyObjectiveRewards } from './pgRewardRepo.js';
import { findRaidZoneIntervalsBatch } from './pgRaidSegments.js';
import { raidRegionGeometries } from './raidRegionGeometries.js';
import { achievements } from '../../../core/services/achievements.js';
import { distanceMeters } from '../../../core/services/homeZone.js';

const firstRaidHit = achievements.find(({ id }) => id === 'first-raid-hit')!;

const regionNames = new Map(raidRegionGeometries.map(({ code, name }) => [code, name]));

const sevenDays = 7 * 24 * 60 * 60 * 1000;
export function hashRaidBatch(batch: RaidBatch): string {
  const payload = [batch.sport, batch.samples.map((sample) => [
    sample.recordedAt, sample.latitude, sample.longitude, sample.accuracyM, sample.altitudeM ?? null, sample.period,
  ])];
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
const sports = {
  run: { reference: 3, maximum: 35 / 3.6 },
  bike: { reference: 7, maximum: 90 / 3.6 },
  swim: { reference: 1, maximum: 3 },
};

interface RaidState {
  receipt: RaidBatchReceipt;
  last?: RaidSample;
  progress: Record<string, { movingS: number; remainder: number }>;
}

export class PgLiveRaids implements LiveRaidRepository {
  constructor(private readonly pool: Pool) {}

  async locateRegion(longitude: number, latitude: number): Promise<string | null> {
    const { rows } = await this.pool.query<{ code: string }>(`
      SELECT code FROM raid_cycle_configs
      WHERE code <> 'national'
        AND ST_Covers(territory, ST_SetSRID(ST_MakePoint($1, $2), 4326))
      ORDER BY code LIMIT 1
    `, [longitude, latitude]);
    return rows[0]?.code ?? null;
  }

  async list(playerId: string, recent: boolean, zones: boolean, raidId?: string, region?: string): Promise<LiveRaidSummary[]> {
    const { rows } = await this.pool.query<LiveRaidSummary>(`
      SELECT r.id, r.name, r.max_health::float8 AS "maxHealth", r.current_health::float8 AS "currentHealth",
         CASE WHEN r.status = 'active' AND r.expires_at <= now() THEN
           CASE WHEN r.cycle_code IS NOT NULL
             THEN 'settling' ELSE 'expired' END
           ELSE r.status END AS status,
         CASE WHEN r.cycle_code = 'national' THEN 'national'
           WHEN r.cycle_code IS NOT NULL THEN 'regional' END AS scope,
         CASE WHEN r.cycle_code <> 'national' THEN r.cycle_code END AS "regionCode",
        r.expires_at AS "expiresAt", r.opens_at AS "opensAt", r.finished_at AS "finishedAt",
        r.run_weight::float8 AS "runWeight", r.bike_weight::float8 AS "bikeWeight",
        r.swim_weight::float8 AS "swimWeight", r.elevation_multiplier::float8 AS "elevationWeight",
        ST_X(r.location) AS longitude, ST_Y(r.location) AS latitude,
        CASE WHEN $3 THEN ST_AsGeoJSON(COALESCE(r.territory,
          ST_Buffer(r.location::geography, r.radius_meters)::geometry))::json END AS zone,
        COALESCE(c.damage, 0)::float8 AS "personalDamage", r.state_version::float8 AS version,
        CASE WHEN r.boss_image_updated_at IS NOT NULL
          THEN '/api/raids/' || r.id || '/image?v=' || (EXTRACT(EPOCH FROM r.boss_image_updated_at) * 1000)::bigint
        END AS "imageUrl"
      FROM raids r
      LEFT JOIN LATERAL (
        SELECT sum(confirmed_damage) AS damage FROM raid_contributions
        WHERE player_id = $1 AND raid_id = r.id
      ) c ON true
       WHERE r.opens_at <= now()
         AND (NOT $2 OR $5::text IS NULL OR r.cycle_code IS NULL OR r.cycle_code IN ('national', $5))
        AND CASE WHEN $4::uuid IS NOT NULL THEN r.id = $4 ELSE
           ((r.status = 'active' OR (r.cycle_code IS NOT NULL AND r.status = 'completed'))
             AND (r.expires_at IS NULL OR r.expires_at > now())) <> $2 END
      ORDER BY COALESCE(r.finished_at, r.expires_at, r.opens_at) DESC, r.id
      LIMIT 30
    `, [playerId, recent, zones, raidId ?? null, region ?? null]);
     return rows.map((raid) => {
       const code = raid.regionCode;
       return code ? { ...raid, regionName: regionNames.get(code) } : raid;
     });
  }

  async confirm(playerId: string, batch: RaidBatch, receivedAt = new Date()): Promise<RaidBatchReceipt | null> {
    await new PgRaidCycles(this.pool).reconcile(receivedAt);
    const client = await this.pool.connect();
    const key = [playerId, batch.recordingId];
    const hash = hashRaidBatch(batch);
    try {
      await client.query('BEGIN');
      await client.query(`INSERT INTO raid_recordings VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [...key, batch.sport]);
      const recording = await client.query<{ sport: RaidSport }>(
        'SELECT sport FROM raid_recordings WHERE player_id=$1 AND recording_id=$2 FOR UPDATE', key);
      const replay = await client.query<{ payload_hash: string; receipt: RaidState }>(
        'SELECT payload_hash, receipt FROM raid_batches WHERE player_id=$1 AND recording_id=$2 AND sequence=$3',
        [...key, batch.sequence]);
      if (replay.rows[0]) return replay.rows[0].payload_hash === hash ? replay.rows[0].receipt.receipt : null;
      const previous = await client.query<{ sequence: number; receipt: RaidState }>(
        'SELECT sequence, receipt FROM raid_batches WHERE player_id=$1 AND recording_id=$2 ORDER BY sequence DESC LIMIT 1', key);
      if (recording.rows[0].sport !== batch.sport || batch.sequence !== (previous.rows[0]?.sequence ?? -1) + 1) return null;

      // Serialize raid updates in the same order, including overlapping raids.
      const locked = await client.query<{
        id: string; current_health: string; elevation_multiplier: string; ended_at: Date | null;
         status: string; run_weight: string; bike_weight: string; swim_weight: string;
         cycle_code: string | null; expires_at: Date | null; reward_xp: number | null;
      }>(`
         SELECT id, current_health, elevation_multiplier, status, run_weight, bike_weight, swim_weight,
           cycle_code, expires_at, reward_xp, LEAST(finished_at, expires_at) AS ended_at
        FROM raids ORDER BY id FOR UPDATE
      `);
       const raids = new Map(locked.rows.map((raid) => [raid.id, raid]));
       const lockedIds = [...raids.keys()];
      const receipt: RaidBatchReceipt = { recordingId: batch.recordingId, sequence: batch.sequence, targetRaidId: null, contributions: [] };
      const progress = previous.rows[0]?.receipt.progress ?? {};
      let last = previous.rows[0]?.receipt.last;
      const { rows: [{ now }] } = await client.query<{ now: number }>(
        'SELECT (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::float8 AS now');
       const arrival = receivedAt.getTime();
      const totals = new Map<string, number>();
      const newlyCompleted: string[] = [];
      const sport = sports[batch.sport];
      let targets: RaidZoneInterval[] = [];
      // Premier passage : segments retenus, dans l'ordre ; `null` = point accepté sans segment,
      // qui remet la cible à zéro. Les zones de tous les segments sont lues en une requête.
      type Step = { start: RaidSample; point: RaidSample; duration: number; distance: number };
      const steps: (Step | null)[] = [];
      for (const point of batch.samples) {
        const time = Date.parse(point.recordedAt);
        if (time > arrival + 5000 || (last && time <= Date.parse(last.recordedAt))) continue;
        const start = last;
        last = point;
        if (!start || start.period !== point.period || Math.max(start.accuracyM, point.accuracyM) > 35) {
          steps.push(null);
          continue;
        }
        const duration = (time - Date.parse(start.recordedAt)) / 1000;
        const distance = distanceMeters(start, point);
        if (duration > 20 || distance / duration < 0.3 || distance / duration > sport.maximum) {
          steps.push(null);
          continue;
        }
        steps.push({ start, point, duration, distance });
      }
      const segments = steps.filter((step): step is Step => step !== null);
      const zonesBySegment = await findRaidZoneIntervalsBatch(
        client, segments.map(({ start, point }) => ({ start, end: point })), lockedIds);
      for (const step of steps) {
        targets = [];
        if (!step) continue;
        const { start, point, duration, distance } = step;
         const zones = zonesBySegment[segments.indexOf(step)];
         targets = zones.filter(({ to }) => to === 1);
         const delta = start.altitudeM === undefined || point.altitudeM === undefined ? 0 : point.altitudeM - start.altitudeM;
         const elevationDelta = Math.abs(delta) <= distance * 0.35 + 2 ? delta : 0;
         const score = (fraction: number, progressKey: string, roundingKey: string, ascentDamagePerMeter: number, weight: number) => {
           const state = progress[progressKey] ??= { movingS: 0, remainder: 0 };
           const rounding = progress[roundingKey] ??= { movingS: 0, remainder: 0 };
           const { damage } = scoreRaidPortion({
            sport: batch.sport, durationS: duration * fraction, distanceM: distance * fraction,
            elevationDeltaM: elevationDelta * fraction, priorMovingS: state.movingS,
            profile: {
              baseDamagePerMeter: 0.1, referenceSpeedMps: sport.reference, speedWeight: 0.5,
              endurance: [{ afterSeconds: 300, bonus: 0.15 }, { afterSeconds: 900, bonus: 0.3 }],
               ascentDamagePerMeter,
              descentPenalty: 0.05,
            },
          });
          state.movingS += duration * fraction;
           const weightedDamage = damage * weight;
           const whole = Math.floor(rounding.remainder + weightedDamage);
           rounding.remainder += weightedDamage - whole;
           return whole;
         };
         const legacy = zones.filter(({ raidId }) => !raids.get(raidId)?.cycle_code);
         for (const { raidId, from, to } of selectRaidPortions(legacy)) {
           const raid = raids.get(raidId)!;
           const expiration = raid.ended_at?.getTime();
           if (expiration !== undefined && arrival > expiration + sevenDays) {
             receipt.expiredContribution = true;
             continue;
           }
           const whole = score(to - from, raidId, raidId, Number(raid.elevation_multiplier) * 0.1, Number(raid[`${batch.sport}_weight`]));
           totals.set(raidId, (totals.get(raidId) ?? 0) + whole);
         }
         const scheduled = zones.filter(({ raidId }) => {
           const raid = raids.get(raidId)!;
           if (!raid.cycle_code) return false;
           if (arrival < raid.expires_at!.getTime() + raidGraceMs) return true;
           receipt.expiredContribution = true;
           return false;
         });
         const isNational = ({ raidId }: RaidZoneInterval) => raids.get(raidId)?.cycle_code === 'national';
         for (const { from, to, raidIds } of combineRaidScopes(
           scheduled.filter((zone) => !isNational(zone)), scheduled.filter(isNational),
         )) {
           const whole = score(to - from, 'scheduled', `carry:${raidIds.join(':')}`, 0.15, 1);
           for (const raidId of raidIds) totals.set(raidId, (totals.get(raidId) ?? 0) + whole);
         }
      }
      for (const [raidId, confirmedDamage] of totals) {
        if (confirmedDamage === 0) continue;
        const raid = raids.get(raidId)!;
         const raidAlreadyEnded = raid.cycle_code
           ? raid.status === 'completed'
           : raid.status !== 'active' || (raid.ended_at?.getTime() ?? Infinity) <= now;
        const appliedDamage = raidAlreadyEnded ? 0 : Math.min(confirmedDamage, Number(raid.current_health));
        if (appliedDamage) {
          await client.query(`UPDATE raids SET current_health = current_health - $2,
            state_version = state_version + 1,
            status = CASE WHEN current_health = $2 THEN 'completed' ELSE status END,
            finished_at = CASE WHEN current_health = $2 THEN clock_timestamp() ELSE finished_at END
             WHERE id=$1`, [raidId, appliedDamage]);
        } else {
          await client.query('UPDATE raids SET state_version=state_version+1 WHERE id=$1', [raidId]);
        }
        if (appliedDamage === Number(raid.current_health)) {
          raid.status = 'completed';
          // Un défi déjà atteint a aussi 0 = 0 : seul un reste réellement épuisé par ce lot compte.
          if (appliedDamage > 0) newlyCompleted.push(raidId);
        }
        receipt.contributions.push({ raidId, confirmedDamage, appliedDamage, raidAlreadyEnded });
      }
      const target = targets
        .filter(({ raidId }) => {
          const raid = raids.get(raidId)!;
          return raid.status === 'active' && (raid.ended_at?.getTime() ?? Infinity) > now;
        })
        .sort((a, b) => a.distanceEndSq - b.distanceEndSq || a.raidId.localeCompare(b.raidId))[0];
      receipt.targetRaidId = target?.raidId ?? null;
      if (previous.rows[0]) {
        await client.query(`UPDATE raid_batches SET receipt = receipt - 'last' - 'progress'
          WHERE player_id=$1 AND recording_id=$2 AND sequence=$3`, [...key, previous.rows[0].sequence]);
      }
      await client.query('INSERT INTO raid_batches VALUES ($1,$2,$3,$4,$5)',
        [...key, batch.sequence, hash, { receipt, progress, last } satisfies RaidState]);
       if (receipt.contributions.some(({ appliedDamage }) => appliedDamage > 0)) {
         // Première contribution appliquée à un défi collectif : le trophée correspondant est débloqué.
         await client.query(`
           INSERT INTO notifications (player_id, type, dedupe_key, payload)
           SELECT $1, 'achievement', $2::text,
             jsonb_build_object('trophy', jsonb_build_object('id', $2::text, 'name', $3::text))
           WHERE NOT EXISTS (
             SELECT FROM raid_contributions WHERE player_id = $1 AND applied_damage > 0
           )
           ON CONFLICT DO NOTHING
         `, [playerId, firstRaidHit.id, firstRaidHit.name]);
       }
       for (const contribution of receipt.contributions) {
        await client.query('INSERT INTO raid_contributions VALUES ($1,$2,$3,$4,$5,$6)',
           [...key, batch.sequence, contribution.raidId, contribution.confirmedDamage, contribution.appliedDamage]);
       }
       const won = receipt.contributions.filter(({ raidId }) => {
         const raid = raids.get(raidId)!;
         return raid.reward_xp && raid.status === 'completed';
       }).map(({ raidId }) => raidId);
       if (won.length) {
         const { rows: levelGains } = await client.query<{ playerId: string; experience: number; xp: number }>(`
           WITH credited AS (
             INSERT INTO raid_reward_receipts (raid_id, player_id, xp)
             SELECT DISTINCT c.raid_id, c.player_id, r.reward_xp
             FROM raid_contributions c JOIN raids r ON r.id = c.raid_id
             WHERE c.raid_id = ANY($1::uuid[]) AND c.confirmed_damage > 0
             ON CONFLICT DO NOTHING
             RETURNING raid_id, player_id, xp
           ), totals AS (
             SELECT player_id, SUM(xp)::integer AS xp FROM credited GROUP BY player_id
           ), announced AS (
             INSERT INTO notifications (player_id, type, dedupe_key, payload)
             SELECT c.player_id, 'raid_defeated', c.raid_id::text, jsonb_build_object(
               'raidId', c.raid_id, 'bossName', r.name, 'xp', c.xp)
             FROM credited c JOIN raids r ON r.id = c.raid_id
             ON CONFLICT DO NOTHING
           )
           UPDATE players p SET experience = p.experience + t.xp,
             level = ((p.experience + t.xp) / 1000) + 1
           FROM totals t WHERE p.id = t.player_id
           RETURNING p.id AS "playerId", p.experience, t.xp
         `, [won]);
         await notifyLevelRewards(client, levelGains);
       }
       // Objectifs communs atteints, événements de l'administration compris (sans `reward_xp`).
       const completedRaids = receipt.contributions
         .filter(({ raidId }) => raids.get(raidId)!.status === 'completed')
         .map(({ raidId }) => raidId);
       await notifyObjectiveRewards(client, { playerId, recordingId: batch.recordingId, sequence: batch.sequence },
         completedRaids, newlyCompleted);
      if (receipt.contributions.length > 0) {
        await client.query("SELECT pg_notify('raid_changed', '')");
      }
      await client.query('COMMIT');
      return receipt;
    } finally {
      try {
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
    }
  }
}
