import type {
  AuthChallenge,
  AuthChallengeKind,
  AuthChallengeRepository,
} from '../../../core/services/authChallenges.js';

export class InMemoryAuthChallengeRepository implements AuthChallengeRepository {
  private readonly challenges = new Map<string, AuthChallenge>();

  async insert(challenge: AuthChallenge, now: number): Promise<void> {
    for (const [id, entry] of this.challenges) {
      if (entry.expiresAt <= now) this.challenges.delete(id);
    }
    this.challenges.set(challenge.id, challenge);
  }

  private matching(id: string, kind: AuthChallengeKind, playerId: string | null, now: number) {
    const challenge = this.challenges.get(id);
    return challenge?.kind === kind && challenge.playerId === playerId && challenge.expiresAt > now
      ? challenge
      : null;
  }

  async find(id: string, kind: AuthChallengeKind, playerId: string | null, now: number) {
    return this.matching(id, kind, playerId, now);
  }

  async consume(id: string, kind: AuthChallengeKind, playerId: string | null, now: number) {
    return this.matching(id, kind, playerId, now) !== null && this.challenges.delete(id);
  }
}
