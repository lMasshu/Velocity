import type { PublicPlayer } from '../entities/player.js';
import type {
  IModerationRepository,
  ReportReason,
} from '../ports/moderationRepository.js';
import type { INotificationRepository } from '../ports/notificationRepository.js';
import type { IPlayerRepository } from '../ports/playerRepository.js';
import { PlayerNotFoundError } from './socialService.js';

export class CannotModerateSelfError extends Error {
  constructor() {
    super('Impossible de se bloquer ou de se signaler soi-même');
    this.name = 'CannotModerateSelfError';
  }
}

/** Le motif « Autre » exige des précisions. */
export class ReportMessageRequiredError extends Error {
  constructor() {
    super('Précise le motif du signalement');
    this.name = 'ReportMessageRequiredError';
  }
}

/**
 * Blocages et signalements. Un blocage cache les deux joueurs l'un à l'autre : suivis
 * retirés dans les deux sens, profil, recherche et suggestions inaccessibles. Le lever
 * ne rétablit aucun suivi.
 */
export class ModerationService {
  constructor(
    private readonly moderation: IModerationRepository,
    private readonly players: IPlayerRepository,
    private readonly notifications: INotificationRepository,
  ) {}

  async block(playerId: string, targetId: string): Promise<void> {
    await this.requireOther(playerId, targetId);
    await this.moderation.block(playerId, targetId);
    // Plus de « X te suit » entre eux.
    await this.notifications.removeFollow(targetId, playerId);
    await this.notifications.removeFollow(playerId, targetId);
  }

  async unblock(playerId: string, targetId: string): Promise<boolean> {
    return this.moderation.unblock(playerId, targetId);
  }

  async listBlocked(playerId: string): Promise<PublicPlayer[]> {
    return this.moderation.listBlocked(playerId);
  }

  async report(
    playerId: string,
    targetId: string,
    reason: ReportReason,
    message: string | undefined,
  ): Promise<void> {
    await this.requireOther(playerId, targetId);
    const text = message?.trim() || null;
    if (reason === 'other' && !text) throw new ReportMessageRequiredError();
    await this.moderation.report({
      reporterId: playerId,
      reportedId: targetId,
      reason,
      message: text,
    });
  }

  /** Les deux joueurs sont-ils cachés l'un à l'autre (blocage dans un sens ou l'autre) ? */
  async isHidden(playerId: string, otherId: string): Promise<boolean> {
    return (await this.moderation.hiddenPlayerIds(playerId)).includes(otherId);
  }

  private async requireOther(playerId: string, targetId: string): Promise<void> {
    if (playerId === targetId) throw new CannotModerateSelfError();
    if (!(await this.players.findById(targetId))) throw new PlayerNotFoundError();
  }
}
