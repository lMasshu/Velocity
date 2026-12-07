import { describe, expect, it } from 'vitest';
import type { ActivitySummary, ActivityType } from '../entities/activity.js';
import { buildCoachAdvice, racePhase } from './coachAdvice.js';

// Mercredi 25 novembre 2026 ; semaine en cours du 23 au 29 novembre.
const NOW = new Date('2026-11-25T10:00:00Z');

let seq = 0;
function outing(km: number, type: ActivityType = 'run', day = '2026-11-24'): ActivitySummary {
  seq += 1;
  return {
    id: `a-${seq}`,
    playerId: 'p1',
    activityType: type,
    startedAt: new Date(`${day}T07:00:00Z`),
    endedAt: new Date(`${day}T08:00:00Z`),
    durationSeconds: km * 360,
    distanceMeters: km * 1000,
    elevationGainMeters: 10,
    privacyRadiusMeters: 200,
    createdAt: new Date(`${day}T08:00:00Z`),
  };
}

/** Semaines précédentes, la plus récente d'abord, chacune donnée par ses distances. */
const weeks = (...list: number[][]) => list.map((week) => week.map((km) => outing(km)));

const advise = (
  text: string | null,
  previousWeeks: ActivitySummary[][],
  currentWeek: ActivitySummary[] = [],
  raceDate: string | null = null,
) => buildCoachAdvice({ goal: { text, raceDate }, now: NOW, currentWeek, previousWeeks });

describe('buildCoachAdvice : volume et régularité', () => {
  it('sans objectif ni sortie : 3 sorties faciles et un jour de repos', () => {
    const result = advise(null, weeks([], [], [], []));
    expect(result.actions).toEqual([
      'Commence par 3 sorties faciles de 20 à 30 min, à une allure où tu peux parler.',
      'Garde au moins 1 jour de repos complet.',
    ]);
    expect(result.warnings).toEqual([]);
    expect(result.facts[0]).toContain('Aucun objectif précis');
  });

  it('vise 10 % de plus que la semaine dernière', () => {
    const result = advise('Garder la forme', weeks([6, 7, 7], [6, 6, 8], [5, 7, 7], [6, 6, 6]));
    expect(result.actions[0]).toBe(
      'Vise environ 22 km sur la semaine en 3 sorties (10 % de plus que la semaine dernière au maximum).',
    );
  });

  it('indique ce qui est déjà fait, puis le volume atteint', () => {
    const previous = weeks([10, 10], [10, 10], [10, 10], [10, 10]);
    expect(advise('Garder la forme', previous, [outing(8)]).actions[0]).toContain(
      'déjà 8 km',
    );
    expect(advise('Garder la forme', previous, [outing(12), outing(10)]).actions[0]).toBe(
      'Volume de la semaine atteint (22 km) : termine la semaine en récupération, sans ajouter de kilomètres.',
    );
  });

  it('alerte quand la hausse dépasse 10 %', () => {
    const result = advise('Garder la forme', weeks([5, 5], [5, 5], [5, 5], [5, 5]), [
      outing(9),
      outing(6),
    ]);
    expect(result.warnings).toEqual([
      'Tu as déjà fait 15 km, soit +50 % par rapport à la semaine dernière (10 km) : au-delà de 10 % de hausse, le risque de blessure augmente.',
    ]);
  });

  it('propose une semaine allégée après 3 semaines de hausse', () => {
    const result = advise('Garder la forme', weeks([10, 10], [9, 9], [8, 8], [8, 8]));
    expect(result.actions[0]).toBe(
      'Vise environ 15 km sur la semaine en 2 sorties (semaine allégée après 3 semaines de hausse).',
    );
  });

  it('un objectif de marche compte tous les sports et ne parle pas de fractionné', () => {
    const previous = [[outing(5, 'walk'), outing(5, 'walk'), outing(5, 'walk')], [], [], []];
    const result = advise('Marcher 5 km par jour', previous);
    expect(result.actions[0]).toContain('Vise environ 17 km sur la semaine');
    expect(result.actions.join(' ')).not.toMatch(/fractionné|Sortie longue/);
  });
});

describe('buildCoachAdvice : préparation de course', () => {
  // 33, 34, 31 et 32 km : régulier, sans 3 semaines de hausse d'affilée.
  const trained = () => weeks([10, 8, 15], [10, 8, 16], [9, 8, 14], [10, 8, 14]);

  it('plan spécifique : volume de course à pied, sortie longue et séance à allure marathon', () => {
    const previous = trained();
    previous[0]!.push(outing(40, 'bike'));
    const result = advise('Courir le marathon de Paris', previous, [], '2027-03-08');

    expect(result.actions).toEqual([
      'Vise environ 36 km de course à pied sur la semaine en 3 sorties (10 % de plus que la semaine dernière au maximum).',
      'Sortie longue : 18 km en endurance fondamentale (tu dois pouvoir parler en courant).',
      '1 séance à allure marathon : 2 à 3 × 15 min, récupération 3 min en trottinant.',
      'Garde au moins 1 jour de repos complet.',
    ]);
    expect(result.facts).toContain('Course visée : marathon (42,195 km).');
    expect(result.facts).toContain('Étape de la préparation : plan spécifique.');
  });

  it('la sortie longue ne dépasse jamais le pic de la distance', () => {
    const previous = weeks([12, 12, 31], [12, 12, 30], [12, 12, 30], [12, 12, 30]);
    const result = advise('Marathon', previous, [], '2027-03-08');
    expect(result.actions).toContain(
      'Sortie longue : 32 km en endurance fondamentale (tu dois pouvoir parler en courant).',
    );
  });

  it('lit la date de course dans le texte', () => {
    const result = advise('Semi-marathon le 21 février 2027', trained());
    expect(result.facts).toContain('Étape de la préparation : plan spécifique.');
    expect(result.actions).toContain(
      '1 séance à allure semi-marathon : 2 à 3 × 10 à 15 min, récupération 3 min en trottinant.',
    );
  });

  it('course lointaine : phase de base avec des accélérations, sans séance spécifique', () => {
    const result = advise('Courir un 10 km', trained(), [], '2027-09-01');
    expect(result.actions).toContain(
      'Ajoute 6 à 8 accélérations de 20 s en fin de footing pour travailler la foulée.',
    );
  });

  it('délai trop court : le dire', () => {
    const result = advise('Courir un marathon', trained(), [], '2027-01-20');
    expect(result.warnings[0]).toContain("c'est court pour préparer un marathon (42,195 km)");
  });

  it('reprise : course-marche et alerte avant le travail spécifique', () => {
    const result = advise('Courir un 10 km', weeks([], [], [], []), [], '2027-03-01');
    expect(result.actions[0]).toContain('en alternant course et marche');
    expect(result.warnings[0]).toContain('reprends progressivement');
  });

  it('affûtage : volume réduit, pas de sortie longue', () => {
    const result = advise('Marathon', trained(), [], '2026-12-12');
    expect(result.actions[0]).toContain('affûtage avant ta course');
    expect(result.actions[0]).toContain('Vise environ 20 km');
    expect(result.actions.join(' ')).not.toContain('Sortie longue :');
  });

  it('semaine de course : footings courts et repos la veille', () => {
    const result = advise('Semi-marathon', trained(), [], '2026-11-29');
    expect(result.actions[0]).toContain("C'est la semaine de ta course (29 novembre 2026)");
    expect(result.actions).toHaveLength(3);
  });

  it('course passée : mettre à jour l’objectif', () => {
    const result = advise('Courir un 10 km le 1er novembre', trained(), [], '2026-11-01');
    expect(result.actions[0]).toBe(
      'Ta course du 1er novembre 2026 est passée : indique ton prochain objectif dans les paramètres.',
    );
  });
});

describe('racePhase', () => {
  it.each([
    ['2026-11-20', 'passed'],
    ['2026-11-30', 'race-week'],
    ['2026-12-12', 'taper'],
    ['2027-01-20', 'too-short'],
    ['2027-03-08', 'specific'],
    ['2027-09-01', 'base'],
  ] as const)('marathon le %s → %s', (date, phase) => {
    expect(racePhase('marathon', new Date(`${date}T09:00:00Z`), NOW)).toBe(phase);
  });

  it('sans date : phase de base', () => {
    expect(racePhase('10k', null, NOW)).toBe('base');
  });
});
