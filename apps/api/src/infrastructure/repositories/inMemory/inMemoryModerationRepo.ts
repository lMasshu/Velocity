import { toPublicPlayer, type PublicPlayer } from '../../../core/entities/player.js';
import type {
  IModerationRepository,
  NewPlayerReport,
} from '../../../core/ports/moderationRepository.js';
import type { InMemoryPlayerRepository } from './inMemoryPlayerRepo.js';
import type { InMemorySocialRepository } from './inMemorySocialRepo.js';

/** Blocages et signalements en mémoire (tests et développement sans PostgreSQL). */
export class InMemoryModerationRepository implements IModerationRepository {
  /** bloqueur → (bloqué → date du blocage) */
  private readonly blocks = new Map<string, Map<string, Date>>();
  /** Signalements reçus, dans l'ordre d'arrivée (lus par les tests). */
  readonly reports: NewPlayerReport[] = [];

  constructor(
    private readonly players: InMemoryPlayerRepository,
    private readonly social: InMemorySocialRepository,
  ) {}

  async block(blockerId: string, blockedId: string): Promise<void> {
    const blocked = this.blocks.get(blockerId) ?? new Map<string, Date>();
    if (!blocked.has(blockedId)) blocked.set(blockedId, new Date());
    this.blocks.set(blockerId, blocked);
    await this.social.unfollow(blockerId, blockedId);
    await this.social.unfollow(blockedId, blockerId);
  }

  async unblock(blockerId: string, blockedId: string): Promise<boolean> {
    return this.blocks.get(blockerId)?.delete(blockedId) ?? false;
  }

  async listBlocked(blockerId: string): Promise<PublicPlayer[]> {
    const blocked = [...(this.blocks.get(blockerId)?.entries() ?? [])].sort(
      (a, b) => b[1].getTime() - a[1].getTime(),
    );
    const byId = new Map(this.players.all().map((player) => [player.id, player]));
    return blocked.flatMap(([id]) => {
      const player = byId.get(id);
      return player ? [toPublicPlayer(player)] : [];
    });
  }

  async hiddenPlayerIds(playerId: string): Promise<string[]> {
    const hidden = new Set(this.blocks.get(playerId)?.keys() ?? []);
    for (const [blockerId, blocked] of this.blocks) {
      if (blocked.has(playerId)) hidden.add(blockerId);
    }
    return [...hidden];
  }

  async report(report: NewPlayerReport): Promise<void> {
    this.reports.push({ ...report });
  }
}
