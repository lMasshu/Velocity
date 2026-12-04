import { activeAccountRestriction } from '../../../core/entities/player.js';
import type {
  AvatarImage,
  IAvatarRepository,
  StoredAvatar,
} from '../../../core/ports/avatarRepository.js';
import type { InMemoryPlayerRepository } from './inMemoryPlayerRepo.js';

/** Photos en mémoire (tests et développement sans PostgreSQL). */
export class InMemoryAvatarRepository implements IAvatarRepository {
  private readonly avatars = new Map<string, StoredAvatar>();

  constructor(private readonly players: InMemoryPlayerRepository) {}

  async save(playerId: string, image: AvatarImage): Promise<Date> {
    // Toujours postérieure à la précédente : l'URL versionnée change à chaque nouvelle photo.
    const previous = this.avatars.get(playerId)?.updatedAt.getTime() ?? 0;
    const updatedAt = new Date(Math.max(Date.now(), previous + 1));
    this.players.setAvatarUpdatedAt(playerId, updatedAt);
    this.avatars.set(playerId, { bytes: Buffer.from(image.bytes), mime: image.mime, updatedAt });
    return updatedAt;
  }

  async remove(playerId: string): Promise<void> {
    if (!this.avatars.delete(playerId)) return;
    this.players.setAvatarUpdatedAt(playerId, null);
  }

  async find(playerId: string): Promise<StoredAvatar | null> {
    const avatar = this.avatars.get(playerId);
    const player = await this.players.findById(playerId);
    // Compte restreint (banni ou suspendu) : photo introuvable, comme sans photo.
    if (!avatar || !player || activeAccountRestriction(player)) return null;
    return { ...avatar, bytes: Buffer.from(avatar.bytes) };
  }
}
