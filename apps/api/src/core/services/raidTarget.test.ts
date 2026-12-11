import { expect, it } from 'vitest';
import { combineRaidScopes, selectRaidPortions } from './raidTarget.js';

it('change de cible à égale distance dans le chevauchement', () => {
  expect(selectRaidPortions([
    { raidId: 'a', from: 0, to: 0.8, distanceStartSq: 0, distanceEndSq: 100 },
    { raidId: 'b', from: 0.2, to: 1, distanceStartSq: 100, distanceEndSq: 0 },
  ])).toEqual([
    { raidId: 'a', from: 0, to: 0.5 },
    { raidId: 'b', from: 0.5, to: 1 },
  ]);
});

it('départage une égalité par identifiant et laisse les trous sans cible', () => {
  expect(selectRaidPortions([
    { raidId: 'b', from: 0.2, to: 0.8, distanceStartSq: 10, distanceEndSq: 10 },
    { raidId: 'a', from: 0.2, to: 0.8, distanceStartSq: 10, distanceEndSq: 10 },
  ])).toEqual([{ raidId: 'a', from: 0.2, to: 0.8 }]);
});

it('crédite le défi national des deux côtés de la frontière régionale', () => {
  const distance = { distanceStartSq: 0, distanceEndSq: 0 };
  const portions = combineRaidScopes([
    { ...distance, raidId: 'bretagne', from: 0, to: 0.6 },
    { ...distance, raidId: 'normandie', from: 0.6, to: 1 },
  ], [{ ...distance, raidId: 'national', from: 0, to: 1 }]);
  expect(portions).toEqual([
    { from: 0, to: 0.6, raidIds: ['bretagne', 'national'] },
    { from: 0.6, to: 1, raidIds: ['normandie', 'national'] },
  ]);
});
