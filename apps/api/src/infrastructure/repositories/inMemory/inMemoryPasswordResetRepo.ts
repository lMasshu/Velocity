import type {
  PasswordResetIssue,
  PasswordResetRepository,
} from '../../../core/ports/passwordResetRepository.js';
import type { InMemoryPlayerRepository } from './inMemoryPlayerRepo.js';

interface StoredToken {
  playerId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

/** Liens de réinitialisation en mémoire, mêmes règles que `PgPasswordResetRepository`. */
export class InMemoryPasswordResetRepository implements PasswordResetRepository {
  private readonly tokens: StoredToken[] = [];

  constructor(private readonly players: InMemoryPlayerRepository) {}

  async issue(request: PasswordResetIssue): Promise<boolean> {
    const mine = this.tokens.filter((token) => token.playerId === request.playerId);
    const recent = mine.filter((token) => token.createdAt >= request.windowStart).length;
    if (recent >= request.maxPerWindow) return false;
    for (const token of mine) this.revoke(token, request.now);
    this.tokens.push({
      playerId: request.playerId,
      tokenHash: request.tokenHash,
      expiresAt: request.expiresAt,
      usedAt: null,
      createdAt: request.now,
    });
    return true;
  }

  async findPlayer(tokenHash: string, now: Date): Promise<string | null> {
    return this.valid(tokenHash, now)?.playerId ?? null;
  }

  async consume(tokenHash: string, passwordHash: string, now: Date): Promise<string | null> {
    const token = this.valid(tokenHash, now);
    if (!token || !this.players.replacePassword(token.playerId, passwordHash)) return null;
    token.usedAt = now;
    for (const other of this.tokens) {
      if (other.playerId === token.playerId) this.revoke(other, now);
    }
    return token.playerId;
  }

  private valid(tokenHash: string, now: Date): StoredToken | undefined {
    return this.tokens.find(
      (token) => token.tokenHash === tokenHash && token.usedAt === null && token.expiresAt > now,
    );
  }

  private revoke(token: StoredToken, now: Date): void {
    if (token.usedAt === null && token.expiresAt > now) token.expiresAt = now;
  }
}
