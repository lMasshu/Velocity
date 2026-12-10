import { describe, expect, it } from 'vitest';
import { rankByDistance, rankByValue } from './distanceRanking.js';

const row = (username: string, distanceMeters: number) => ({
  player: { id: username.toLowerCase(), username },
  distanceMeters,
  activityCount: 1,
});

describe('rankByDistance', () => {
  it('classe par distance décroissante avec un rang de compétition (1, 1, 3)', () => {
    const ranked = rankByDistance([row('Hugo', 5000), row('Lea', 8000), row('Zoe', 8000), row('Max', 0)]);
    expect(ranked.map((entry) => [entry.player.username, entry.rank])).toEqual([
      ['Lea', 1],
      ['Zoe', 1],
      ['Hugo', 3],
      ['Max', 4],
    ]);
  });

  it('départage l’affichage des ex aequo par pseudo, sans tenir compte de la casse', () => {
    const ranked = rankByDistance([row('zoe', 100), row('Arthur', 100), row('bea', 100)]);
    expect(ranked.map((entry) => [entry.player.username, entry.rank])).toEqual([
      ['Arthur', 1],
      ['bea', 1],
      ['zoe', 1],
    ]);
  });

  it('garde les autres champs et ne modifie pas la liste reçue', () => {
    const rows = [row('Hugo', 1), row('Lea', 2)];
    const ranked = rankByDistance(rows);
    expect(ranked[0]).toEqual({ ...row('Lea', 2), rank: 1 });
    expect(rows.map((entry) => entry.player.username)).toEqual(['Hugo', 'Lea']);
    expect(rankByDistance([])).toEqual([]);
  });
});

describe('rankByValue', () => {
  it('classe selon la valeur demandée, pas selon la distance', () => {
    const rows = [
      { ...row('Hugo', 9000), points: 10 },
      { ...row('Lea', 1000), points: 40 },
      { ...row('Zoe', 5000), points: 40 },
    ];
    const ranked = rankByValue(rows, (entry) => entry.points);
    expect(ranked.map((entry) => [entry.player.username, entry.rank])).toEqual([
      ['Lea', 1],
      ['Zoe', 1],
      ['Hugo', 3],
    ]);
  });
});
