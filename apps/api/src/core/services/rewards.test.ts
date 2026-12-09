import { describe, expect, it } from 'vitest';
import { RARITIES } from './achievements.js';
import { crossedRewards, rewards, rewardThresholds, rewardViews } from './rewards.js';

describe('catalogue des récompenses', () => {
  it('forme une seule série de cadres, de plus en plus rares', () => {
    expect(rewards.map(({ id }) => id)).toEqual([
      'frame-level-5', 'frame-level-10', 'frame-level-20', 'frame-level-30', 'frame-level-50',
      'frame-objectives-1', 'frame-level-75', 'frame-objectives-5', 'frame-level-100', 'frame-objectives-15',
    ]);
    const rank = rewards.map(({ rarity }) => RARITIES.length - RARITIES.indexOf(rarity));
    expect(rank).toEqual([...rank].sort((a, b) => a - b));
    expect(new Set(rewards.map(({ id }) => id)).size).toBe(rewards.length);
  });

  it('parle de sport, sans vocabulaire de jeu de rôle ni tutoiement (#149)', () => {
    for (const { name, description } of rewards) {
      expect(`${name} ${description}`).not.toMatch(/quête|raid|boss|XP|aventurier|guilde|butin|\btu\b|\bton\b/i);
    }
  });

  it('débloque au seuil exact et borne l’avancement à la cible', () => {
    const views = rewardViews({ level: 20, completedObjectives: 4 });
    expect(views.find(({ id }) => id === 'frame-level-20')).toMatchObject({ unlocked: true, progress: 20, target: 20 });
    expect(views.find(({ id }) => id === 'frame-level-30')).toMatchObject({ unlocked: false, progress: 20, target: 30 });
    expect(views.find(({ id }) => id === 'frame-objectives-1')).toMatchObject({ unlocked: true, progress: 1 });
    expect(views.find(({ id }) => id === 'frame-objectives-5')).toMatchObject({ unlocked: false, progress: 4 });
    expect(rewardViews({ level: 1, completedObjectives: 0 }).every(({ unlocked }) => !unlocked)).toBe(true);
  });

  it('ne notifie que les seuils franchis par le gain, même s’il en franchit plusieurs', () => {
    expect(crossedRewards('level', 4, 5).map(({ id }) => id)).toEqual(['frame-level-5']);
    expect(crossedRewards('level', 5, 9)).toEqual([]);
    expect(crossedRewards('level', 9, 21).map(({ id }) => id)).toEqual(['frame-level-10', 'frame-level-20']);
    expect(crossedRewards('objectives', 0, 2).map(({ id }) => id)).toEqual(['frame-objectives-1']);
    expect(rewardThresholds('objectives').targets).toEqual([1, 5, 15]);
  });
});
