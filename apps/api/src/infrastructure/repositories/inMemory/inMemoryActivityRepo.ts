import type {
  Activity,
  ActivitySummary,
  ExternalActivityRef,
} from '../../../core/entities/activity.js';
import type { Player } from '../../../core/entities/player.js';
import {
  DuplicateActivityError,
  type IActivityRepository,
} from '../../../core/ports/activityRepository.js';

export class InMemoryActivityRepository implements IActivityRepository {
  private readonly activities = new Map<string, Activity>();
  private pendingWrite: Promise<void> = Promise.resolve();

  create(activity: Activity): Promise<Activity> {
    return this.persist(activity, (saved) => saved);
  }

  createWithExperience(
    activity: Activity,
    creditExperience: () => Promise<Player>,
  ): Promise<{ activity: Activity; player: Player }> {
    return this.persist(activity, async (saved) => ({
      activity: saved,
      player: await creditExperience(),
    }));
  }

  private persist<T>(activity: Activity, prepare: (saved: Activity) => T | Promise<T>): Promise<T> {
    // Garde les contrôles de doublon et le crédit dans le même ordre pour les envois concurrents.
    const write = this.pendingWrite.then(() => this.persistNext(activity, prepare));
    this.pendingWrite = write.then(() => undefined, () => undefined);
    return write;
  }

  private async persistNext<T>(
    activity: Activity,
    prepare: (saved: Activity) => T | Promise<T>,
  ): Promise<T> {
    if (activity.external) {
      const existing = await this.findByExternalRef(activity.playerId, activity.external);
      if (existing) throw new DuplicateActivityError(existing.id);
    }
    if (this.activities.has(activity.id)) throw new Error('Identifiant de course indisponible.');
    const stored = structuredClone(activity);
    const result = await prepare(structuredClone(stored));
    this.activities.set(activity.id, stored);
    return result;
  }

  async findById(id: string): Promise<Activity | null> {
    const act = this.activities.get(id);
    return act ? structuredClone(act) : null;
  }

  async findByPlayerId(playerId: string, limit = 20): Promise<Activity[]> {
    return this.newestFirst((a) => a.playerId === playerId)
      .slice(0, limit)
      .map((a) => structuredClone(a));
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
