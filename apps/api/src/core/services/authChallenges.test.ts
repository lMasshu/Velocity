import { describe, expect, it } from 'vitest';
import { InMemoryAuthChallengeRepository } from '../../infrastructure/repositories/inMemory/inMemoryAuthChallengeRepo.js';
import { AuthChallenges } from './authChallenges.js';

describe('AuthChallenges', () => {
  it('isole la méthode et le joueur et refuse une validation concurrente', async () => {
    const challenges = new AuthChallenges(new InMemoryAuthChallengeRepository());
    const attempt = await challenges.issue('passkey-registration', 'alice');
    expect(await challenges.read(attempt.id, 'passkey-login', null)).toBeNull();
    expect(await challenges.read(attempt.id, 'passkey-registration', 'bob')).toBeNull();
    const results = await Promise.all([
      challenges.consume(attempt.id, 'passkey-registration', 'alice'),
      challenges.consume(attempt.id, 'passkey-registration', 'alice'),
    ]);
    expect(results.sort()).toEqual([false, true]);
  });

  it('refuse un défi expiré au moment de la consommation', async () => {
    let now = 0;
    const challenges = new AuthChallenges(new InMemoryAuthChallengeRepository(), () => now);
    const attempt = await challenges.issue('google-login', null);
    now = 299_999;
    expect(await challenges.read(attempt.id, 'google-login', null)).toEqual(attempt);
    now += 1;
    expect(await challenges.consume(attempt.id, 'google-login', null)).toBe(false);
    expect(await challenges.read(attempt.id, 'google-login', null)).toBeNull();
  });
});
