import { randomBytes, randomUUID } from 'node:crypto';

export type AuthChallengeKind = 'google-login' | 'google-link' | 'passkey-login' | 'passkey-registration';

export interface AuthChallenge {
  id: string;
  nonce: string;
  kind: AuthChallengeKind;
  playerId: string | null;
  expiresAt: number;
}

export interface AuthChallengeRepository {
  insert(challenge: AuthChallenge, now: number): Promise<void>;
  find(id: string, kind: AuthChallengeKind, playerId: string | null, now: number): Promise<AuthChallenge | null>;
  consume(id: string, kind: AuthChallengeKind, playerId: string | null, now: number): Promise<boolean>;
}

export class AuthChallenges {
  constructor(
    private readonly repository: AuthChallengeRepository,
    private readonly now: () => number = Date.now,
  ) {}

  async issue(kind: AuthChallengeKind, playerId: string | null): Promise<AuthChallenge> {
    const now = this.now();
    const challenge = {
      id: randomUUID(),
      nonce: randomBytes(32).toString('base64url'),
      kind,
      playerId,
      expiresAt: now + 5 * 60_000,
    };
    await this.repository.insert(challenge, now);
    return challenge;
  }

  read(id: string, kind: AuthChallengeKind, playerId: string | null) {
    return this.repository.find(id, kind, playerId, this.now());
  }

  consume(id: string, kind: AuthChallengeKind, playerId: string | null) {
    return this.repository.consume(id, kind, playerId, this.now());
  }
}
