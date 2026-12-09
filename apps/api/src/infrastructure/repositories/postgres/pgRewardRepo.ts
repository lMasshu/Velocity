import type { Pool } from 'pg';
import type { RewardRepository, RewardState } from '../../../core/ports/rewardRepository.js';
import type { RewardSlot } from '../../../core/services/rewards.js';
import { crossedRewards, rewardThresholds } from '../../../core/services/rewards.js';
import { levelForExperience } from '../../../core/services/xpRules.js';
import { isUuid } from './pgErrors.js';

type Db = Pick<Pool, 'query'>;

/**
 * Objectifs communs atteints : défis collectifs `completed` auxquels le joueur a contribué
 * (toute ligne de `raid_contributions` a des dégâts confirmés). Miroir de `completedObjectives`.
 */
const COMPLETED_OBJECTIVES_SQL = `
  SELECT count(DISTINCT c.raid_id)::int FROM raid_contributions c
    JOIN raids r ON r.id = c.raid_id AND r.status = 'completed'
   WHERE c.player_id = p.id`;

const REWARD_PAYLOAD_SQL = `jsonb_build_object('reward', jsonb_build_object('id', f.id, 'name', f.name))`;

const slotColumns: Record<RewardSlot, string> = { frame: 'equipped_frame' };

export class PgRewardRepository implements RewardRepository {
  constructor(private readonly pool: Pool) {}

  async readState(playerId: string): Promise<RewardState | null> {
    if (!isUuid(playerId)) return null;
    const { rows } = await this.pool.query<{ level: number; completed: number; equipped_frame: string | null }>(
      `SELECT p.level, (${COMPLETED_OBJECTIVES_SQL}) AS completed, p.equipped_frame
         FROM players p WHERE p.id = $1`,
      [playerId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      facts: { level: row.level, completedObjectives: row.completed },
      equipped: { frame: row.equipped_frame },
    };
  }

  async equip(playerId: string, slot: RewardSlot, rewardId: string | null): Promise<void> {
    await this.pool.query(`UPDATE players SET ${slotColumns[slot]} = $2 WHERE id = $1`, [playerId, rewardId]);
  }
}

/**
 * Notifie les cadres de niveau franchis par un gain d'XP, dans la transaction de ce gain.
 * `experience` est l'XP après le gain : le niveau d'avant s'en déduit.
 */
export async function notifyLevelRewards(
  db: Db,
  gains: readonly { playerId: string; experience: number; xp: number }[],
): Promise<void> {
  for (const { playerId, experience, xp } of gains) {
    const crossed = crossedRewards('level', levelForExperience(experience - xp), levelForExperience(experience));
    if (crossed.length === 0) continue;
    await db.query(
      `INSERT INTO notifications (player_id, type, dedupe_key, payload)
       SELECT $1, 'reward_unlocked', f.id, ${REWARD_PAYLOAD_SQL}
         FROM unnest($2::text[], $3::text[]) AS f(id, name)
       ON CONFLICT DO NOTHING`,
      [playerId, crossed.map(({ id }) => id), crossed.map(({ name }) => name)],
    );
  }
}

/**
 * Notifie les cadres d'objectifs communs franchis par un lot de défi collectif, dans sa transaction.
 * `completedRaidIds` : défis atteints auxquels le lot contribue ; `newlyCompletedRaidIds` : ceux que
 * ce lot a fait atteindre. Avant le lot, un joueur ne comptait ni ces derniers, ni les lignes du lot.
 * Rien n'est notifié en dessous d'un seuil déjà franchi avant la mise en ligne : pas de rattrapage.
 */
export async function notifyObjectiveRewards(
  db: Db,
  batch: { playerId: string; recordingId: string; sequence: number },
  completedRaidIds: readonly string[],
  newlyCompletedRaidIds: readonly string[],
): Promise<void> {
  if (completedRaidIds.length === 0) return;
  const thresholds = rewardThresholds('objectives');
  // Seuls l'auteur du lot et les contributeurs des défis que ce lot fait atteindre peuvent
  // franchir un seuil : pour les autres, avant = après. Les exclure évite de recompter tout
  // un défi national déjà atteint à chaque lot tardif, sous le verrou des défis collectifs.
  await db.query(
    `WITH contributors AS (
       SELECT $2::uuid AS player_id
       UNION
       SELECT player_id FROM raid_contributions WHERE raid_id = ANY($1::uuid[])
     ), counts AS (
       SELECT c.player_id,
              count(DISTINCT c.raid_id)::int AS after,
              count(DISTINCT c.raid_id) FILTER (
                WHERE c.raid_id <> ALL($1::uuid[])
                  AND NOT (c.player_id = $2 AND c.recording_id = $3 AND c.sequence = $4)
              )::int AS before
         FROM raid_contributions c
         JOIN raids r ON r.id = c.raid_id AND r.status = 'completed'
        WHERE c.player_id IN (SELECT player_id FROM contributors)
        GROUP BY c.player_id
     )
     INSERT INTO notifications (player_id, type, dedupe_key, payload)
     SELECT counts.player_id, 'reward_unlocked', f.id, ${REWARD_PAYLOAD_SQL}
       FROM counts
       JOIN unnest($5::text[], $6::text[], $7::int[]) AS f(id, name, target)
         ON counts.before < f.target AND counts.after >= f.target
     ON CONFLICT DO NOTHING`,
    [
      newlyCompletedRaidIds, batch.playerId, batch.recordingId, batch.sequence,
      thresholds.ids, thresholds.names, thresholds.targets,
    ],
  );
}
