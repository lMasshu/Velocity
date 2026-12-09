import type { Pool } from 'pg';
import type { RewardRepository, RewardState } from '../../../core/ports/rewardRepository.js';
import { raidBossImagePath } from '../../../core/services/raidBossImage.js';
import type { CompletedEvent, EquippedRewards, RewardFacts } from '../../../core/services/rewards.js';
import { crossedRewards, newlyUnlockedRewards } from '../../../core/services/rewards.js';
import { levelForExperience } from '../../../core/services/xpRules.js';
import { isUuid } from './pgErrors.js';

type Db = Pick<Pool, 'query'>;

interface EventRow {
  raidId: string;
  name: string;
  imageUpdatedAt: string | null;
}

/**
 * Défis nationaux antérieurs aux cycles, sans code de cycle : mêmes identifiants que
 * `pgRaidCycles` et `CollectiveChallengeHistory`. Ils comptent comme nationaux, jamais comme
 * des événements de l'administration (sinon « Bannière France métropolitaine »).
 */
const LEGACY_NATIONAL_SQL = `r.id IN ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'bbbbbbbc-bbbb-4bbb-8bbb-bbbbbbbbbbbb')`;
const NATIONAL_SQL = `(r.cycle_code = 'national' OR ${LEGACY_NATIONAL_SQL})`;
const EVENT_SQL = `(r.cycle_code IS NULL AND NOT ${LEGACY_NATIONAL_SQL})`;
/** Codes des régions dont un défi régional (code de cycle = code de région) est compté. */
const regionsSql = (filter = 'TRUE') => `COALESCE(array_agg(DISTINCT r.cycle_code)
  FILTER (WHERE r.cycle_code <> 'national' AND ${filter}), '{}')`;

/**
 * Objectifs communs atteints : défis collectifs `completed` auxquels le joueur a contribué
 * (toute ligne de `raid_contributions` a des dégâts confirmés). Le national a le code de cycle
 * `national`, un événement de l'administration n'a pas de code de cycle.
 */
const COMPLETED_OBJECTIVES_SQL = `
  SELECT count(*)::int AS completed,
         count(*) FILTER (WHERE ${NATIONAL_SQL})::int AS national,
         COALESCE(jsonb_agg(jsonb_build_object(
           'raidId', r.id, 'name', r.name, 'imageUpdatedAt', r.boss_image_updated_at
         ) ORDER BY r.finished_at DESC NULLS LAST, r.id) FILTER (WHERE ${EVENT_SQL}), '[]') AS events,
         ${regionsSql()} AS regions
    FROM raids r
   WHERE r.status = 'completed'
     AND r.id IN (SELECT c.raid_id FROM raid_contributions c WHERE c.player_id = p.id)`;

type EquippedSlot = keyof EquippedRewards;

const slotColumns: Record<EquippedSlot, string> = { frame: 'equipped_frame', banner: 'equipped_banner' };

function toCompletedEvents(rows: readonly EventRow[]): CompletedEvent[] {
  return rows.map(({ raidId, name, imageUpdatedAt }) => ({
    raidId,
    name,
    imageUrl: raidBossImagePath(raidId, imageUpdatedAt),
  }));
}

export class PgRewardRepository implements RewardRepository {
  constructor(private readonly pool: Pool) {}

  async readState(playerId: string): Promise<RewardState | null> {
    if (!isUuid(playerId)) return null;
    const { rows } = await this.pool.query<{
      level: number;
      completed: number;
      national: number;
      events: EventRow[];
      regions: string[];
      equipped_frame: string | null;
      equipped_banner: string | null;
    }>(
      `SELECT p.level, o.completed, o.national, o.events, o.regions, p.equipped_frame, p.equipped_banner
         FROM players p
         CROSS JOIN LATERAL (${COMPLETED_OBJECTIVES_SQL}) o
        WHERE p.id = $1`,
      [playerId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      facts: {
        level: row.level,
        completedObjectives: row.completed,
        completedNational: row.national,
        completedEvents: toCompletedEvents(row.events),
        completedRegions: row.regions,
      },
      equipped: { frame: row.equipped_frame, banner: row.equipped_banner },
    };
  }

  async equip(playerId: string, changes: Partial<EquippedRewards>): Promise<void> {
    const slots = (Object.keys(slotColumns) as EquippedSlot[]).filter((slot) => changes[slot] !== undefined);
    if (slots.length === 0) return;
    // Les colonnes viennent de `slotColumns`, jamais du client ; seules les valeurs sont paramétrées.
    const assignments = slots.map((slot, index) => `${slotColumns[slot]} = $${index + 2}`).join(', ');
    await this.pool.query(
      `UPDATE players SET ${assignments} WHERE id = $1`,
      [playerId, ...slots.map((slot) => changes[slot])],
    );
  }
}

const NOTIFY_SQL = `
  INSERT INTO notifications (player_id, type, dedupe_key, payload)
  SELECT f.player_id, 'reward_unlocked', f.id,
         jsonb_build_object('reward', jsonb_build_object('id', f.id, 'name', f.name))
    FROM unnest($1::uuid[], $2::text[], $3::text[]) AS f(player_id, id, name)
  ON CONFLICT DO NOTHING`;

async function insertRewardNotifications(
  db: Db,
  unlocked: readonly { playerId: string; id: string; name: string }[],
): Promise<void> {
  if (unlocked.length === 0) return;
  await db.query(NOTIFY_SQL, [
    unlocked.map(({ playerId }) => playerId),
    unlocked.map(({ id }) => id),
    unlocked.map(({ name }) => name),
  ]);
}

/**
 * Notifie les cadres de niveau franchis par un gain d'XP, dans la transaction de ce gain.
 * `experience` est l'XP après le gain : le niveau d'avant s'en déduit.
 */
export async function notifyLevelRewards(
  db: Db,
  gains: readonly { playerId: string; experience: number; xp: number }[],
): Promise<void> {
  await insertRewardNotifications(db, gains.flatMap(({ playerId, experience, xp }) =>
    crossedRewards('level', levelForExperience(experience - xp), levelForExperience(experience))
      .map(({ id, name }) => ({ playerId, id, name }))));
}

interface ObjectiveFactsRow {
  player_id: string;
  after_completed: number;
  before_completed: number;
  after_national: number;
  before_national: number;
  after_events: EventRow[];
  before_events: EventRow[];
  after_regions: string[];
  before_regions: string[];
}

function objectiveFacts(
  completed: number,
  national: number,
  events: readonly EventRow[],
  regions: readonly string[],
): RewardFacts {
  // Le niveau ne change pas dans un lot de défi collectif : il est notifié par `notifyLevelRewards`.
  return {
    level: 0,
    completedObjectives: completed,
    completedNational: national,
    completedEvents: toCompletedEvents(events),
    completedRegions: regions,
  };
}

/**
 * Notifie les récompenses d'objectifs communs (cadres, bannières, palettes, marqueurs) débloquées
 * par un lot de défi collectif, dans sa transaction. `completedRaidIds` : défis atteints auxquels le lot contribue ;
 * `newlyCompletedRaidIds` : ceux que ce lot a fait atteindre. Avant le lot, un joueur ne comptait
 * ni ces derniers, ni les lignes du lot. Rien n'est notifié en dessous d'un seuil déjà franchi
 * avant la mise en ligne : pas de rattrapage.
 */
export async function notifyObjectiveRewards(
  db: Db,
  batch: { playerId: string; recordingId: string; sequence: number },
  completedRaidIds: readonly string[],
  newlyCompletedRaidIds: readonly string[],
): Promise<void> {
  if (completedRaidIds.length === 0) return;
  // Seuls l'auteur du lot et les contributeurs des défis que ce lot fait atteindre peuvent
  // débloquer une récompense : pour les autres, avant = après. Les exclure évite de recompter
  // tout un défi national déjà atteint à chaque lot tardif, sous le verrou des défis collectifs.
  const before = `c.raid_id <> ALL($1::uuid[])
    AND NOT (c.player_id = $2 AND c.recording_id = $3 AND c.sequence = $4)`;
  // Seule la bannière d'un événement auquel ce lot contribue peut se débloquer : les autres
  // événements sont identiques avant et après, inutile de les agréger pour tout le national.
  const batchEvent = `${EVENT_SQL} AND c.raid_id = ANY($5::uuid[])`;
  const event = `jsonb_build_object('raidId', r.id, 'name', r.name, 'imageUpdatedAt', NULL)`;
  const { rows } = await db.query<ObjectiveFactsRow>(
    `WITH contributors AS (
       SELECT $2::uuid AS player_id
       UNION
       SELECT player_id FROM raid_contributions WHERE raid_id = ANY($1::uuid[])
     )
     SELECT c.player_id,
            count(DISTINCT c.raid_id)::int AS after_completed,
            count(DISTINCT c.raid_id) FILTER (WHERE ${before})::int AS before_completed,
            count(DISTINCT c.raid_id) FILTER (WHERE ${NATIONAL_SQL})::int AS after_national,
            count(DISTINCT c.raid_id) FILTER (WHERE ${NATIONAL_SQL} AND ${before})::int AS before_national,
            COALESCE(jsonb_agg(DISTINCT ${event}) FILTER (WHERE ${batchEvent}), '[]') AS after_events,
            COALESCE(jsonb_agg(DISTINCT ${event}) FILTER (WHERE ${batchEvent} AND ${before}), '[]') AS before_events,
            -- Une région peut avoir été atteinte par un défi d'un autre cycle : comptée sur tout l'historique.
            ${regionsSql()} AS after_regions,
            ${regionsSql(before)} AS before_regions
       FROM raid_contributions c
       JOIN raids r ON r.id = c.raid_id AND r.status = 'completed'
      WHERE c.player_id IN (SELECT player_id FROM contributors)
      GROUP BY c.player_id`,
    [newlyCompletedRaidIds, batch.playerId, batch.recordingId, batch.sequence, completedRaidIds],
  );
  await insertRewardNotifications(db, rows.flatMap((row) =>
    newlyUnlockedRewards(
      objectiveFacts(row.before_completed, row.before_national, row.before_events, row.before_regions),
      objectiveFacts(row.after_completed, row.after_national, row.after_events, row.after_regions),
    ).map(({ id, name }) => ({ playerId: row.player_id, id, name }))));
}
