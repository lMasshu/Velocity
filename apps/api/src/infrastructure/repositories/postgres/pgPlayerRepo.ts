import type { Pool } from 'pg';
import type {
  AccountVisibility,
  CoachGoal,
  NewPlayer,
  Player,
  PracticedSport,
  TrackMaskMeters,
  TrackPrivacy,
  TrackVisibility,
} from '../../../core/entities/player.js';
import {
  type IPlayerRepository,
  PlayerConflictError,
} from '../../../core/ports/playerRepository.js';
import { isUuid, uniqueViolation } from './pgErrors.js';
import { notifyLevelRewards } from './pgRewardRepo.js';

interface PlayerRow {
  id: string;
  username: string;
  email: string;
  password_hash: string | null;
  auth0_sub: string | null;
  level: number;
  experience: number;
  coach_enabled: boolean;
  coach_goal_text: string | null;
  /** Formatée en AAAA-MM-JJ par la requête : pas de conversion de fuseau horaire. */
  coach_race_date: string | null;
  created_at: Date;
  avatar_updated_at: Date | null;
  practiced_sport: PracticedSport | null;
  account_visibility: AccountVisibility;
  account_status: 'active' | 'suspended' | 'banned';
  suspended_until: Date | null;
  moderation_note: string | null;
  equipped_frame: string | null;
  track_visibility: TrackVisibility;
  track_mask_meters: TrackMaskMeters;
  track_mask_seed: string;
  session_version: number;
  read_receipts: boolean;
}

const COLUMNS =
  `id, username, email, password_hash, auth0_sub, level, experience, coach_enabled, coach_goal_text, to_char(coach_race_date, 'YYYY-MM-DD') AS coach_race_date, created_at, avatar_updated_at, practiced_sport, account_visibility, account_status, suspended_until, moderation_note, equipped_frame, track_visibility, track_mask_meters, track_mask_seed, session_version, read_receipts`;

function toPlayer(row: PlayerRow): Player {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    passwordHash: row.password_hash,
    auth0Sub: row.auth0_sub,
    level: row.level,
    experience: row.experience,
    coachEnabled: row.coach_enabled,
    coachGoal: { text: row.coach_goal_text, raceDate: row.coach_race_date },
    createdAt: row.created_at,
    avatarUpdatedAt: row.avatar_updated_at,
    practicedSport: row.practiced_sport,
    accountVisibility: row.account_visibility,
    accountStatus: row.account_status,
    suspendedUntil: row.suspended_until,
    moderationNote: row.moderation_note,
    equippedFrame: row.equipped_frame,
    trackPrivacy: {
      visibility: row.track_visibility,
      maskMeters: row.track_mask_meters,
      seed: row.track_mask_seed,
    },
    sessionVersion: row.session_version,
    readReceipts: row.read_receipts,
  };
}

function conflictField(constraint: string): PlayerConflictError['field'] {
  if (constraint.includes('username')) return 'username';
  if (constraint.includes('auth0')) return 'auth0Sub';
  return 'email';
}

export class PgPlayerRepository implements IPlayerRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async findById(id: string): Promise<Player | null> {
    if (!isUuid(id)) return null;
    return this.one(`SELECT ${COLUMNS} FROM players WHERE id = $1`, [id]);
  }

  async findByEmail(email: string): Promise<Player | null> {
    // Colonne CITEXT : comparaison insensible à la casse.
    return this.one(`SELECT ${COLUMNS} FROM players WHERE email = $1`, [email]);
  }

  async findByUsername(username: string): Promise<Player | null> {
    return this.one(`SELECT ${COLUMNS} FROM players WHERE username = $1`, [username]);
  }

  async findByAuth0Sub(auth0Sub: string): Promise<Player | null> {
    return this.one(`SELECT ${COLUMNS} FROM players WHERE auth0_sub = $1`, [auth0Sub]);
  }

  async create(input: NewPlayer): Promise<Player> {
    try {
      const player = await this.one(
        `INSERT INTO players
           (username, email, password_hash, auth0_sub, coach_enabled, coach_goal_text, coach_race_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING ${COLUMNS}`,
        [
          input.username,
          input.email,
          input.passwordHash,
          input.auth0Sub,
          input.coachEnabled ?? false,
          input.coachGoal?.text ?? null,
          input.coachGoal?.raceDate ?? null,
        ],
      );
      return player!;
    } catch (err) {
      const constraint = uniqueViolation(err);
      if (constraint !== null) throw new PlayerConflictError(conflictField(constraint));
      throw err;
    }
  }

  async linkAuth0Sub(id: string, auth0Sub: string): Promise<Player> {
    try {
      const player = await this.one(
        `UPDATE players SET auth0_sub = $2 WHERE id = $1
         AND (auth0_sub IS NULL OR auth0_sub = $2)
         AND COALESCE(account_status, 'active') <> 'banned'
         AND (account_status IS DISTINCT FROM 'suspended' OR suspended_until <= now())
         RETURNING ${COLUMNS}`,
        [id, auth0Sub],
      );
      if (!player) throw new PlayerConflictError('auth0Sub');
      return player;
    } catch (error) {
      if (uniqueViolation(error) !== null) throw new PlayerConflictError('auth0Sub');
      throw error;
    }
  }

  async addExperience(id: string, xpDelta: number): Promise<Player> {
    const xp = Math.trunc(xpDelta);
    // Une seule requête : aucune perte d'XP si plusieurs activités arrivent en même temps.
    const player = await this.required(
      `UPDATE players
          SET experience = experience + $2,
              level = ((experience + $2) / 1000) + 1
        WHERE id = $1
        RETURNING ${COLUMNS}`,
      [id, xp],
      id,
    );
    // Dans la transaction de l'appelant quand il en a une (activité, défi du jour, trophée).
    await notifyLevelRewards(this.pool, [{ playerId: id, experience: player.experience, xp }]);
    return player;
  }

  async updatePracticedSport(id: string, sport: PracticedSport | null): Promise<Player> {
    return this.required(
      `UPDATE players SET practiced_sport = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, sport],
      id,
    );
  }

  async updateAccountVisibility(id: string, visibility: AccountVisibility): Promise<Player> {
    return this.required(
      `UPDATE players SET account_visibility = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, visibility],
      id,
    );
  }

  async updateTrackPrivacy(
    id: string,
    settings: Pick<TrackPrivacy, 'visibility' | 'maskMeters'>,
  ): Promise<Player> {
    return this.required(
      `UPDATE players SET track_visibility = $2, track_mask_meters = $3 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, settings.visibility, settings.maskMeters],
      id,
    );
  }

  async updateReadReceipts(id: string, enabled: boolean): Promise<Player> {
    return this.required(
      `UPDATE players SET read_receipts = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, enabled],
      id,
    );
  }

  async updateCoachSettings(
    id: string,
    settings: { coachEnabled?: boolean; coachGoal?: CoachGoal },
  ): Promise<Player> {
    const current = await this.findById(id);
    if (!current) throw new Error(`Player ${id} not found`);

    const enabled =
      settings.coachEnabled !== undefined ? settings.coachEnabled : current.coachEnabled;
    const goal = settings.coachGoal !== undefined ? settings.coachGoal : current.coachGoal;

    return this.required(
      `UPDATE players SET coach_enabled = $2, coach_goal_text = $3, coach_race_date = $4
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, enabled, goal.text, goal.raceDate],
      id,
    );
  }

  private async one(sql: string, params: unknown[]): Promise<Player | null> {
    const { rows } = await this.pool.query<PlayerRow>(sql, params);
    return rows[0] ? toPlayer(rows[0]) : null;
  }

  private async required(sql: string, params: unknown[], id: string): Promise<Player> {
    const player = isUuid(id) ? await this.one(sql, params) : null;
    if (!player) throw new Error(`Player ${id} not found`);
    return player;
  }
}
