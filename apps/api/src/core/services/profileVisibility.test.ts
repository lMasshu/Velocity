import { describe, expect, it } from 'vitest';
import { visibleProfileDetails } from './profileVisibility.js';
import type { SocialProfileDetails } from '../ports/socialRepository.js';

const details = (following: boolean, followsMe: boolean): SocialProfileDetails => ({
  following,
  followsMe,
  followerCount: 12,
  followingCount: 7,
  activitySummary: following
    ? { activityCount: 3, distanceMeters: 15_000, durationSeconds: 5400 }
    : null,
});

describe('visibilité du profil', () => {
  it('un compte public montre tout, comme avant', () => {
    expect(visibleProfileDetails({ accountVisibility: 'public' }, details(true, false))).toEqual({
      ...details(true, false),
      restricted: false,
    });
    // Compte créé avant la visibilité : public.
    expect(visibleProfileDetails({}, details(false, false)).restricted).toBe(false);
  });

  it('un compte privé ne montre que l’en-tête à qui n’est pas son ami', () => {
    for (const [following, followsMe] of [
      [false, false],
      [true, false], // abonné, mais pas suivi en retour
      [false, true],
    ] as const) {
      expect(
        visibleProfileDetails({ accountVisibility: 'private' }, details(following, followsMe)),
      ).toEqual({ following, followsMe, restricted: true });
    }
  });

  it('un compte privé montre tout à ses amis (suivi réciproque)', () => {
    expect(visibleProfileDetails({ accountVisibility: 'private' }, details(true, true))).toEqual({
      ...details(true, true),
      restricted: false,
    });
  });
});
