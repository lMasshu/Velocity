import { describe, expect, it } from 'vitest';
import { detectRaceDistance, parseRaceDate } from './coachPlanFacts.js';

// Lundi 30 novembre 2026, 10 h UTC
const NOW = new Date('2026-11-30T10:00:00Z');
const iso = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

describe('detectRaceDistance', () => {
  it.each([
    ['un semi en mars', 'half'],
    ['mon premier semi-marathon', 'half'],
    ['un marathon', 'marathon'],
    ['courir un 10 km', '10k'],
    ['un 10k', '10k'],
    ['mon premier 5 km', '5k'],
  ])('« %s » → %s', (text, expected) => {
    expect(detectRaceDistance(text)).toBe(expected);
  });

  it('aucune distance inventée', () => {
    expect(detectRaceDistance('Garder la forme')).toBeNull();
    expect(detectRaceDistance('Courir 15 km par semaine')).toBeNull();
  });
});

describe('parseRaceDate', () => {
  it.each([
    ['en mars 2027', '2027-03-15'],
    ['le 12 avril 2027', '2027-04-12'],
    ['le 12 avril', '2027-04-12'],
    ['le 1er mai', '2027-05-01'],
    ['fin mai', '2027-05-25'],
    ['début juin 2027', '2027-06-05'],
    ['mi-janvier', '2027-01-15'],
    ['le 20 décembre', '2026-12-20'],
    ['dans 6 semaines', '2027-01-11'],
    ['dans 3 mois', '2027-02-28'],
  ])('« %s » → %s', (text, expected) => {
    expect(iso(parseRaceDate(text, NOW))).toBe(expected);
  });

  it('pas de date inventée', () => {
    expect(parseRaceDate('je commence maintenant', NOW)).toBeNull();
    expect(parseRaceDate('un 10 km rapidement', NOW)).toBeNull();
  });
});
