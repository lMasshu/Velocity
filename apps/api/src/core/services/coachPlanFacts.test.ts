import { describe, expect, it } from 'vitest';
import {
  buildPlanFacts,
  detectRaceDistance,
  buildPlanCalendar,
  parseRaceDate,
  unrealisticGoalReply,
} from './coachPlanFacts.js';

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

  it("à défaut, l'objectif déclaré du joueur", () => {
    expect(detectRaceDistance('donne-moi un programme', 'marathon')).toBe('marathon');
    expect(detectRaceDistance('donne-moi un programme', 'casual')).toBeNull();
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

describe('buildPlanFacts', () => {
  const facts = (text: string, workouts = 3, km = 20) =>
    buildPlanFacts({ text, now: NOW, workoutsLast7Days: workouts, kmLast7Days: km }).join('\n');

  it('échéance lointaine : phase de base puis plan spécifique, avec les dates', () => {
    const text = facts('un semi en mars 2027');
    expect(text).toContain('10 à 12 semaines');
    expect(text).toContain('Jusqu\'au 21 décembre 2026, phase de base');
    expect(text).toContain('À partir du 21 décembre 2026 : plan spécifique de 12 semaines');
  });

  it('échéance dans la fourchette : le plan commence maintenant', () => {
    expect(facts('un 10 km dans 9 semaines')).toContain('dans 9 semaines : le plan spécifique commence maintenant');
  });

  it('échéance trop courte : le dire et proposer autre chose', () => {
    const text = facts("Je n'ai jamais couru, un marathon dans 3 semaines");
    expect(text).toContain('délai trop court');
    expect(text).toContain('distance plus courte');
    expect(text).toContain('débute ou reprend');
    expect(text).toContain('course-marche');
  });

  it("pic de sortie longue adapté à la distance (jamais 42 km pour un marathon)", () => {
    expect(facts('un marathon en octobre 2027')).toContain('30 à 32 km (3 h maximum)');
    expect(facts('un 5 km en février')).toContain('7 à 10 km');
  });

  it('sans distance : demander laquelle', () => {
    expect(facts('donne-moi un programme')).toContain('Distance de course non précisée');
  });

  it('aucune sortie récente : conseil conditionnel, pas de verdict « débutant »', () => {
    const text = facts('un 10 km en avril 2027', 0, 0);
    expect(text).toContain("s'il débute ou reprend");
  });
});

describe('unrealisticGoalReply', () => {
  const reply = (text: string) => unrealisticGoalReply('Lea', { text, now: NOW });

  it('délai trop court : distance plus courte ou date plus lointaine', () => {
    const text = reply('un marathon dans 3 semaines')!;
    expect(text).toContain('Lea, un marathon (42,195 km) dans 3 semaines');
    expect(text).toContain('au moins 12 semaines, idéalement 16 à 18');
    expect(text).toContain('un 10 km ou un semi-marathon');
    expect(text).toContain('22 mars 2027');
  });

  it('débutant : 5 km et course-marche', () => {
    const text = reply("je n'ai jamais couru, un semi dans 4 semaines")!;
    expect(text).toContain('de viser un 5 km');
    expect(text).toContain('course-marche alternée');
  });

  it("rien à signaler quand l'objectif est réaliste ou la date inconnue", () => {
    expect(reply('un 10 km dans 9 semaines')).toBeNull();
    expect(reply('un marathon')).toBeNull();
    expect(reply('donne-moi un programme dans 2 semaines')).toBeNull();
  });
});

describe('buildPlanCalendar', () => {
  const calendar = (text: string) => buildPlanCalendar({ text, now: NOW });

  it('échéance lointaine : base, développement, semaines allégées, affûtage, course, dans cet ordre', () => {
    expect(calendar('un semi en mars 2027')).toBe(
      [
        'Calendrier pour ton semi-marathon (21,1 km) :',
        "- Jusqu'au 21 décembre 2026 : phase de base, 2 à 3 sorties faciles par semaine, volume en hausse de 10 % maximum par semaine.",
        "- Du 21 décembre 2026 au 28 février 2027 (10 semaines) : développement, sortie longue allongée progressivement jusqu'à 16 à 20 km.",
        '- Semaines allégées (volume -20 à -30 %) : à partir du 11 janvier 2027, du 8 février 2027.',
        '- Du 1er mars 2027 à la course (2 semaines) : affûtage, volume réduit de 30 à 50 %, pas de sortie longue.',
        '- Course : 15 mars 2027.',
      ].join('\n'),
    );
  });

  it('délai court : plan raccourci, affûtage la dernière semaine', () => {
    const text = calendar('un 10 km dans 6 semaines')!;
    expect(text).toContain('Délai court (6 semaines)');
    expect(text).toContain('Du 30 novembre 2026 au 3 janvier 2027 (5 semaines) : développement');
    expect(text).toContain('Du 4 janvier 2027 à la course (1 semaine) : affûtage');
    expect(text).toContain('Course : 11 janvier 2027.');
  });

  it('sans date : les durées, et la demande de la date', () => {
    const text = calendar('un 10 km')!;
    expect(text).toContain('8 à 10 semaines');
    expect(text).toContain('Donne-moi la date de ta course');
  });

  it('pas de calendrier sans distance, ni quand le délai est trop court', () => {
    expect(calendar('donne-moi un programme')).toBeNull();
    expect(calendar('un marathon dans 3 semaines')).toBeNull();
  });
});
