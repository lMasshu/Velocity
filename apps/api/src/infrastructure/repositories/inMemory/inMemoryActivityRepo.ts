import type {
  Activity,
  ActivityListItem,
  ActivitySummary,
  ExternalActivityRef,
} from '../../../core/entities/activity.js';
import type { Player } from '../../../core/entities/player.js';
import {
  DuplicateActivityError,
  type AwardActivityXp,
  type IActivityRepository,
} from '../../../core/ports/activityRepository.js';
import type { IPlayerRepository } from '../../../core/ports/playerRepository.js';
import type { PrivacyRadiusMeters } from '../../../core/services/activitySeries.js';
import {
  ACTIVE_DAY_MIN_MINUTES,
  levelForExperience,
  xpDay,
  xpWeek,
  type ActivityXp,
  type XpContext,
} from '../../../core/services/xpRules.js';

export class InMemoryActivityRepository implements IActivityRepository {
  private readonly activities = new Map<string, Activity>();
  /** Détail du barème par sortie (minutes créditées, bonus), comme les colonnes xp_* en base. */
  private readonly xpDetails = new Map<string, ActivityXp>();
  private pendingWrite: Promise<void> = Promise.resolve();

  create(activity: Activity): Promise<Activity> {
    return this.persist(activity, (stored) => structuredClone(stored));
  }

  /** Calcule l'XP d'après les sorties déjà enregistrées, puis la crédite avec la sortie. */
  createWithExperience(
    activity: Activity,
    award: AwardActivityXp,
    players: Pick<IPlayerRepository, 'findById' | 'addExperience'>,
  ): Promise<{ activity: Activity; player: Player }> {
    return this.persist(activity, async (stored) => {
      const player = await players.findById(activity.playerId);
      if (!player) throw new Error('Joueur introuvable.');
      const xp = award(this.xpContext(activity, player.experience));
      const updated = await players.addExperience(activity.playerId, xp.xpEarned);
      stored.xpEarned = xp.xpEarned;
      this.xpDetails.set(activity.id, xp);
      return { activity: structuredClone(stored), player: updated };
    });
  }

  /** Même lecture que PgActivityRepository.xpContext, sur les sorties en mémoire. */
  private xpContext(activity: Activity, experience: number): XpContext {
    const day = xpDay(activity.startedAt);
    const week = xpWeek(activity.startedAt);
    let weeklyBonusGranted = false;
    const activeDays = new Set<string>();
    for (const other of this.activities.values()) {
      if (other.playerId !== activity.playerId || xpWeek(other.startedAt) !== week) continue;
      const xp = this.xpDetails.get(other.id);
      const minutes = xp?.creditedMinutes ?? 0;
      const otherDay = xpDay(other.startedAt);
      if (minutes >= ACTIVE_DAY_MIN_MINUTES) activeDays.add(otherDay);
      if (xp?.weeklyBonus) weeklyBonusGranted = true;
    }
    return {
      playerLevel: levelForExperience(experience),
      activeDaysThisWeek: activeDays.size,
      dayAlreadyActive: activeDays.has(day),
      weeklyBonusGranted,
    };
  }

  private persist<T>(activity: Activity, prepare: (stored: Activity) => T | Promise<T>): Promise<T> {
    // Garde les contrôles de doublon et le crédit dans le même ordre pour les envois concurrents.
    const write = this.pendingWrite.then(() => this.persistNext(activity, prepare));
    this.pendingWrite = write.then(() => undefined, () => undefined);
    return write;
  }

  private async persistNext<T>(
    activity: Activity,
    prepare: (stored: Activity) => T | Promise<T>,
  ): Promise<T> {
    if (activity.external) {
      const existing = await this.findByExternalRef(activity.playerId, activity.external);
      if (existing) throw new DuplicateActivityError(existing.id);
    }
    if (this.activities.has(activity.id)) throw new Error('Identifiant de course indisponible.');
    // `prepare` peut compléter la sortie (XP) avant qu'elle soit enregistrée.
    const stored = structuredClone(activity);
    const result = await prepare(stored);
    this.activities.set(activity.id, stored);
    return result;
  }

  async findById(id: string): Promise<Activity | null> {
    const act = this.activities.get(id);
    return act ? structuredClone(act) : null;
  }

  async updatePrivacyRadius(
    playerId: string,
    activityId: string,
    radiusMeters: PrivacyRadiusMeters,
  ): Promise<boolean> {
    const activity = this.activities.get(activityId);
    if (!activity || activity.playerId !== playerId) return false;
    activity.privacyRadiusMeters = radiusMeters;
    return true;
  }

  async findByPlayerId(playerId: string, limit = 20): Promise<ActivityListItem[]> {
    return this.newestFirst((a) => a.playerId === playerId)
      .slice(0, limit)
      .map(({ recording: _recording, ...item }) => structuredClone(item));
  }

  async findSummariesBetween(
    playerId: string,
    from: Date,
    to: Date,
    limit: number,
  ): Promise<ActivitySummary[]> {
    return this.newestFirst(
      (a) =>
        a.playerId === playerId &&
        a.startedAt.getTime() >= from.getTime() &&
        a.startedAt.getTime() < to.getTime(),
    )
      .slice(0, limit)
      .map(({ coordinates: _coordinates, recording: _recording, ...summary }) =>
        structuredClone(summary),
      );
  }

  /** Toutes les activités (copies), pour le dépôt social en mémoire. */
  all(): Activity[] {
    return Array.from(this.activities.values(), (a) => structuredClone(a));
  }

  /** Plus récente en premier ; à départ identique, la dernière enregistrée d'abord. */
  private newestFirst(predicate: (activity: Activity) => boolean): Activity[] {
    return Array.from(this.activities.values())
      .filter(predicate)
      .sort(
        (a, b) =>
          b.startedAt.getTime() - a.startedAt.getTime() ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      );
  }

  async findByExternalRef(
    playerId: string,
    ref: ExternalActivityRef,
  ): Promise<Activity | null> {
    for (const activity of this.activities.values()) {
      if (
        activity.playerId === playerId &&
        activity.external?.source === ref.source &&
        activity.external.id === ref.id
      ) {
        return structuredClone(activity);
      }
    }
    return null;
  }
}
