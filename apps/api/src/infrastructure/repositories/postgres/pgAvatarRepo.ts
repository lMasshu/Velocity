import type { Pool } from 'pg';
import type {
  AvatarImage,
  AvatarMime,
  IAvatarRepository,
  StoredAvatar,
} from '../../../core/ports/avatarRepository.js';
import { visibleAccountSql } from './accountRestriction.js';
import { isUuid } from './pgErrors.js';

/** Photo de profil stockée dans la table players (colonnes avatar_*). */
export class PgAvatarRepository implements IAvatarRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async save(playerId: string, image: AvatarImage): Promise<Date> {
    if (!isUuid(playerId)) throw new Error(`Player ${playerId} not found`);
    const { rows } = await this.pool.query<{ avatar_updated_at: Date }>(
      `UPDATE players
          SET avatar_image = $2, avatar_mime = $3, avatar_updated_at = now()
        WHERE id = $1
        RETURNING avatar_updated_at`,
      [playerId, image.bytes, image.mime],
    );
    if (!rows[0]) throw new Error(`Player ${playerId} not found`);
    return rows[0].avatar_updated_at;
  }

  async remove(playerId: string): Promise<void> {
    if (!isUuid(playerId)) return;
    await this.pool.query(
      `UPDATE players SET avatar_image = NULL, avatar_mime = NULL, avatar_updated_at = NULL
        WHERE id = $1`,
      [playerId],
    );
  }

  async find(playerId: string): Promise<StoredAvatar | null> {
    if (!isUuid(playerId)) return null;
    const { rows } = await this.pool.query<{
      avatar_image: Buffer;
      avatar_mime: AvatarMime;
      avatar_updated_at: Date;
    }>(
      `SELECT avatar_image, avatar_mime, avatar_updated_at
         FROM players p
        WHERE p.id = $1 AND p.avatar_image IS NOT NULL
          AND ${visibleAccountSql('p')}`,
      [playerId],
    );
    const row = rows[0];
    return row
      ? { bytes: row.avatar_image, mime: row.avatar_mime, updatedAt: row.avatar_updated_at }
      : null;
  }
}
