import { describe, expect, it } from 'vitest';
import { RARITIES } from './achievements.js';
import { regions } from './regions.js';
import type { RewardFacts } from './rewards.js';
import {
  crossedRewards,
  equippedBannerView,
  findReward,
  isKnownRewardId,
  newlyUnlockedRewards,
  playerCatalogue,
  rewards,
  rewardViews,
} from './rewards.js';

const EVENT_ID = '7d4a2f1e-9b3c-4e8a-a1d2-3c4b5a6f7e80';
const noFacts: RewardFacts = {
  level: 1,
  completedObjectives: 0,
  completedNational: 0,
  completedEvents: [],
  completedRegions: [],
};
const marathon = { raidId: EVENT_ID, name: 'Marathon de Paris', imageUrl: `/api/raids/${EVENT_ID}/image?v=1` };

describe('catalogue des récompenses', () => {
  it('forme une seule série de cadres, de plus en plus rares', () => {
    const frames = rewards.filter(({ slot }) => slot === 'frame');
    expect(frames.map(({ id }) => id)).toEqual([
      'frame-level-5', 'frame-level-10', 'frame-level-20', 'frame-level-30', 'frame-level-50',
      'frame-objectives-1', 'frame-level-75', 'frame-objectives-5', 'frame-level-100', 'frame-objectives-15',
    ]);
    const rank = frames.map(({ rarity }) => RARITIES.length - RARITIES.indexOf(rarity));
    expect(rank).toEqual([...rank].sort((a, b) => a - b));
    expect(new Set(rewards.map(({ id }) => id)).size).toBe(rewards.length);
  });

  it('parle de sport, sans vocabulaire de jeu de rôle ni tutoiement (#149)', () => {
    const facts = { ...noFacts, completedEvents: [marathon] };
    for (const { name, description } of playerCatalogue(facts)) {
      expect(`${name} ${description}`).not.toMatch(/quête|raid|boss|XP|aventurier|guilde|butin|\btu\b|\bton\b/i);
    }
  });

  it('débloque au seuil exact et borne l’avancement à la cible', () => {
    const views = rewardViews({ ...noFacts, level: 20, completedObjectives: 4 });
    expect(views.find(({ id }) => id === 'frame-level-20')).toMatchObject({ unlocked: true, progress: 20, target: 20 });
    expect(views.find(({ id }) => id === 'frame-level-30')).toMatchObject({ unlocked: false, progress: 20, target: 30 });
    expect(views.find(({ id }) => id === 'frame-objectives-1')).toMatchObject({ unlocked: true, progress: 1 });
    expect(views.find(({ id }) => id === 'frame-objectives-5')).toMatchObject({ unlocked: false, progress: 4 });
    expect(rewardViews(noFacts).every(({ unlocked }) => !unlocked)).toBe(true);
  });

  it('ne notifie que les seuils franchis par le gain, même s’il en franchit plusieurs', () => {
    expect(crossedRewards('level', 4, 5).map(({ id }) => id)).toEqual(['frame-level-5']);
    expect(crossedRewards('level', 5, 9)).toEqual([]);
    expect(crossedRewards('level', 9, 21).map(({ id }) => id)).toEqual(['frame-level-10', 'frame-level-20']);
  });
});

describe('bannières de profil', () => {
  it('débloque la bannière France au premier objectif national atteint', () => {
    const france = (completedNational: number) =>
      rewardViews({ ...noFacts, completedNational }).find(({ id }) => id === 'banner-france');
    expect(france(0)).toMatchObject({ slot: 'banner', unlocked: false, progress: 0, target: 1 });
    expect(france(3)).toMatchObject({ unlocked: true, progress: 1 });
  });

  it('n’ajoute une bannière d’événement qu’à ses contributeurs, avec son image', () => {
    expect(rewardViews(noFacts).some(({ id }) => id.startsWith('banner-event-'))).toBe(false);
    expect(rewardViews({ ...noFacts, completedEvents: [marathon] })).toContainEqual({
      id: `banner-event-${EVENT_ID}`,
      slot: 'banner',
      name: 'Bannière Marathon de Paris',
      description: 'Contribuer à l’objectif commun de l’événement « Marathon de Paris ».',
      rarity: 'epic',
      unlocked: true,
      progress: 1,
      target: 1,
      imageUrl: marathon.imageUrl,
    });
    expect(findReward(`banner-event-${EVENT_ID}`, noFacts)).toBeUndefined();
  });

  it('reconnaît un identifiant possible par emplacement, sans accepter n’importe quelle chaîne', () => {
    expect(isKnownRewardId('frame', 'frame-level-5')).toBe(true);
    expect(isKnownRewardId('banner', 'frame-level-5')).toBe(false);
    expect(isKnownRewardId('banner', 'banner-france')).toBe(true);
    expect(isKnownRewardId('banner', `banner-event-${EVENT_ID}`)).toBe(true);
    expect(isKnownRewardId('frame', `banner-event-${EVENT_ID}`)).toBe(false);
    expect(isKnownRewardId('banner', 'banner-event-inconnu')).toBe(false);
  });

  it('n’affiche sur un profil que la bannière équipée encore débloquée', () => {
    const facts = { ...noFacts, completedNational: 1, completedEvents: [{ ...marathon, imageUrl: null }] };
    expect(equippedBannerView(facts, { frame: null, banner: 'banner-france' }))
      .toEqual({ id: 'banner-france', name: 'Bannière France', imageUrl: null });
    expect(equippedBannerView(facts, { frame: null, banner: `banner-event-${EVENT_ID}` }))
      .toEqual({ id: `banner-event-${EVENT_ID}`, name: 'Bannière Marathon de Paris', imageUrl: null });
    expect(equippedBannerView(noFacts, { frame: null, banner: 'banner-france' })).toBeNull();
    expect(equippedBannerView(facts, { frame: null, banner: 'frame-level-5' })).toBeNull();
    expect(equippedBannerView(facts, { frame: 'frame-level-5', banner: null })).toBeNull();
  });

  it('repère les récompenses débloquées entre deux états, événements compris', () => {
    const before = { ...noFacts, completedObjectives: 4 };
    const after = { ...noFacts, completedObjectives: 5, completedNational: 1, completedEvents: [marathon] };
    expect(newlyUnlockedRewards(before, after).map(({ id }) => id))
      .toEqual(['frame-objectives-5', 'banner-france', `banner-event-${EVENT_ID}`]);
    expect(newlyUnlockedRewards(after, after)).toEqual([]);
  });
});

describe('palettes régionales', () => {
  it('propose une palette par région, débloquée par un défi régional atteint dans cette région', () => {
    const palettes = rewards.filter(({ slot }) => slot === 'palette');
    expect(palettes.map(({ id }) => id)).toEqual(regions.map(({ code }) => `palette-region-${code}`));

    const views = rewardViews({ ...noFacts, completedRegions: ['53'] });
    expect(views.find(({ id }) => id === 'palette-region-53')).toEqual({
      id: 'palette-region-53',
      slot: 'palette',
      name: 'Palette Bretagne',
      description: 'Contribuer à un défi collectif « Bretagne » dont l’objectif commun est atteint.',
      rarity: 'rare',
      unlocked: true,
      progress: 1,
      target: 1,
    });
    expect(views.find(({ id }) => id === 'palette-region-93')).toMatchObject({
      name: 'Palette Provence-Alpes-Côte d’Azur',
      unlocked: false,
      progress: 0,
    });
  });

  it('ne s’équipe pas sur le compte : la palette reste propre à l’appareil', () => {
    expect(isKnownRewardId('frame', 'palette-region-53')).toBe(false);
    expect(isKnownRewardId('banner', 'palette-region-53')).toBe(false);
  });

  it('repère une région nouvellement atteinte, pas une région déjà comptée', () => {
    const before = { ...noFacts, completedRegions: ['11'] };
    expect(newlyUnlockedRewards(before, { ...noFacts, completedRegions: ['11', '84'] }).map(({ id }) => id))
      .toEqual(['palette-region-84']);
    expect(newlyUnlockedRewards(before, before)).toEqual([]);
  });
});
