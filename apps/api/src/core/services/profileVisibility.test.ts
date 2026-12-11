import { describe, expect, it } from 'vitest';
import {
  canSeeAchievements,
  canSeeActivities,
  canSeeTeamDistance,
  visibleProfileDetails,
} from './profileVisibility.js';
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

describe('visibilité des trophées et exploits', () => {
  it('un compte public les montre à ses abonnés seulement', () => {
    const publicAccount = { accountVisibility: 'public' } as const;
    expect(canSeeAchievements(publicAccount, { following: true, followsMe: false })).toBe(true);
    expect(canSeeAchievements(publicAccount, { following: false, followsMe: true })).toBe(false);
    expect(canSeeAchievements({}, { following: true, followsMe: false })).toBe(true);
  });

  it('un compte privé les réserve à ses amis', () => {
    const privateAccount = { accountVisibility: 'private' } as const;
    expect(canSeeAchievements(privateAccount, { following: true, followsMe: true })).toBe(true);
    expect(canSeeAchievements(privateAccount, { following: true, followsMe: false })).toBe(false);
    expect(canSeeAchievements(privateAccount, { following: false, followsMe: true })).toBe(false);
  });
});

describe('distance d’un coéquipier au classement hebdomadaire', () => {
  const RELATIONS = [
    { following: false, followsMe: false },
    { following: true, followsMe: false },
    { following: false, followsMe: true },
    { following: true, followsMe: true },
  ] as const;

  it('le lecteur voit toujours sa propre distance, même avec un compte privé', () => {
    const me = { id: 'moi', accountVisibility: 'private' } as const;
    for (const relation of RELATIONS) {
      expect(canSeeTeamDistance(me, 'moi', relation)).toBe(true);
    }
  });

  it('un compte public montre sa distance à tous ses coéquipiers, même sans suivi', () => {
    for (const relation of RELATIONS) {
      expect(canSeeTeamDistance({ id: 'lea', accountVisibility: 'public' }, 'moi', relation)).toBe(true);
      // Compte créé avant la visibilité : public.
      expect(canSeeTeamDistance({ id: 'lea' }, 'moi', relation)).toBe(true);
    }
  });

  it('un compte privé ne la montre qu’à ses amis réciproques', () => {
    const prive = { id: 'lea', accountVisibility: 'private' } as const;
    expect(canSeeTeamDistance(prive, 'moi', { following: true, followsMe: true })).toBe(true);
    expect(canSeeTeamDistance(prive, 'moi', { following: true, followsMe: false })).toBe(false);
    expect(canSeeTeamDistance(prive, 'moi', { following: false, followsMe: true })).toBe(false);
    expect(canSeeTeamDistance(prive, 'moi', { following: false, followsMe: false })).toBe(false);
  });

  it('suit canSeeActivities pour un compte privé', () => {
    const prive = { id: 'lea', accountVisibility: 'private' } as const;
    for (const relation of RELATIONS) {
      expect(canSeeTeamDistance(prive, 'moi', relation)).toBe(canSeeActivities(prive, relation));
    }
  });
});
