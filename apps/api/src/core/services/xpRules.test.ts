import { describe, expect, it } from 'vitest';
import {
  computeActivityXp,
  creditedMinutes,
  levelFactor,
  levelForExperience,
  xpDay,
  xpWeek,
  type ActivityXpInput,
  type XpContext,
} from './xpRules.js';

const FIRST_OUTING: XpContext = {
  playerLevel: 1,
  activeDaysThisWeek: 0,
  dayAlreadyActive: false,
  weeklyBonusGranted: false,
};

function outing(
  activityType: ActivityXpInput['activityType'],
  minutes: number,
  km: number,
  elevationGainMeters = 0,
): ActivityXpInput {
  return {
    activityType,
    durationSeconds: minutes * 60,
    distanceMeters: km * 1000,
    elevationGainMeters,
  };
}

describe('levelFactor', () => {
  it('garde 100 % jusqu’au niveau 5, puis baisse lentement sans descendre sous 30 %', () => {
    expect(levelFactor(1)).toBe(1);
    expect(levelFactor(5)).toBe(1);
    expect(levelFactor(6)).toBeCloseTo(0.91, 2);
    expect(levelFactor(10)).toBeCloseTo(0.67, 2);
    expect(levelFactor(20)).toBeCloseTo(0.4, 2);
    expect(levelFactor(60)).toBe(0.3);
    expect(levelFactor(Number.NaN)).toBe(1);
  });

  it('garde un niveau tous les 1 000 XP', () => {
    expect(levelForExperience(0)).toBe(1);
    expect(levelForExperience(999)).toBe(1);
    expect(levelForExperience(9000)).toBe(10);
  });
});

describe('creditedMinutes : une sortie sans déplacement ne rapporte pas', () => {
  it('compte toute la durée dès que le joueur a bougé, même très lentement', () => {
    expect(creditedMinutes(3600, 2000)).toBe(60);
    expect(creditedMinutes(7200, 3000)).toBe(120);
    // Très lent : 300 m en une heure, toutes les minutes comptent.
    expect(creditedMinutes(3600, 300)).toBe(60);
    expect(creditedMinutes(3600, 200)).toBe(60);
  });

  it('annule les minutes d’une sortie où le joueur n’a bougé que de quelques mètres', () => {
    expect(creditedMinutes(3600, 0)).toBe(0);
    expect(creditedMinutes(3600, 150)).toBe(0);
    expect(creditedMinutes(3600, 199)).toBe(0);
    expect(creditedMinutes(3600, Number.NaN)).toBe(0);
  });
});

describe('computeActivityXp', () => {
  it('débutant : 30 min de course (3 km, 20 m de D+) au niveau 1', () => {
    expect(computeActivityXp(outing('run', 30, 3, 20), FIRST_OUTING)).toEqual({
      xpEarned: 60,
      creditedMinutes: 30,
      weeklyBonus: false,
    });
  });

  it('2 XP par minute active, sans réduction selon la durée', () => {
    expect(computeActivityXp(outing('run', 60, 10), FIRST_OUTING).xpEarned).toBe(120);
    expect(computeActivityXp(outing('run', 180, 30), FIRST_OUTING).xpEarned).toBe(360);
    // Une 2e sortie dans la journée vaut autant que la 1re.
    expect(computeActivityXp(outing('run', 30, 5), FIRST_OUTING).xpEarned).toBe(60);
  });

  it('à durée égale, la marche et le vélo rapportent un peu moins que la course', () => {
    expect(computeActivityXp(outing('walk', 60, 4), FIRST_OUTING).xpEarned).toBe(90);
    expect(computeActivityXp(outing('bike', 60, 25), FIRST_OUTING).xpEarned).toBe(90);
  });

  it('ultra-trail de 8 h (80 km, 4 000 m de D+) : bonus plafonné, puis réduit par le niveau', () => {
    const ultra = outing('trail', 480, 80, 4000);
    // 480 min × 2 XP + 60 de bonus de D+ plafonné.
    expect(computeActivityXp(ultra, FIRST_OUTING).xpEarned).toBe(1020);
    expect(computeActivityXp(ultra, { ...FIRST_OUTING, playerLevel: 5 }).xpEarned).toBe(1020);
    expect(computeActivityXp(ultra, { ...FIRST_OUTING, playerLevel: 10 }).xpEarned).toBe(680);
  });

  it('le bonus de dénivelé est réservé au trail et à la randonnée, plafonné à 60', () => {
    // Une heure, 10 km et 500 m de D+.
    expect(computeActivityXp(outing('run', 60, 10, 500), FIRST_OUTING).xpEarned).toBe(120);
    expect(computeActivityXp(outing('trail', 60, 10, 500), FIRST_OUTING).xpEarned).toBe(170);
    expect(computeActivityXp(outing('trail', 60, 10, 1500), FIRST_OUTING).xpEarned).toBe(180);
    expect(computeActivityXp(outing('bike', 60, 25, 800), FIRST_OUTING).xpEarned).toBe(90);
  });

  it('VTT et ski de fond ont le bonus de dénivelé', () => {
    // Une heure et 500 m de D+.
    expect(computeActivityXp(outing('mtb', 60, 20, 500), FIRST_OUTING).xpEarned).toBe(170);
    expect(
      computeActivityXp(outing('cross-country-ski', 60, 12, 500), FIRST_OUTING).xpEarned,
    ).toBe(170);
  });

  it('aucune XP pour 1 h sans bouger, même avec du dénivelé fantôme', () => {
    // Chrono oublié à l'arrêt : 300 m de D+ dus au bruit d'altitude.
    expect(computeActivityXp(outing('hike', 60, 0, 300), FIRST_OUTING)).toEqual({
      xpEarned: 0,
      creditedMinutes: 0,
      weeklyBonus: false,
    });
    // Quelques mètres de dérive GPS en une heure.
    expect(computeActivityXp(outing('walk', 60, 0.05, 0), FIRST_OUTING).xpEarned).toBe(0);
    // Ni jour actif ni bonus de régularité.
    expect(
      computeActivityXp(outing('run', 60, 0.1), { ...FIRST_OUTING, activeDaysThisWeek: 2 }),
    ).toMatchObject({ xpEarned: 0, weeklyBonus: false });
  });

  it('un marcheur très lent garde toutes ses minutes', () => {
    // 1 km en une heure : 60 min × 2 XP × 0,75.
    expect(computeActivityXp(outing('walk', 60, 1), FIRST_OUTING).xpEarned).toBe(90);
  });

  it('une vraie montée raide garde tout son dénivelé', () => {
    // Randonnée de 2 h : 3 km et 900 m de D+ → 120 min × 2 XP + 60 de bonus.
    expect(computeActivityXp(outing('hike', 120, 3, 900), FIRST_OUTING).xpEarned).toBe(300);
  });

  it('bonus de régularité au 3e jour actif de la semaine, une seule fois', () => {
    const third = { ...FIRST_OUTING, activeDaysThisWeek: 2 };
    expect(computeActivityXp(outing('run', 30, 3), third)).toMatchObject({
      xpEarned: 160,
      weeklyBonus: true,
    });
    expect(
      computeActivityXp(outing('run', 30, 3), { ...third, weeklyBonusGranted: true }).weeklyBonus,
    ).toBe(false);
    // Le jour compte déjà : pas de nouveau jour actif.
    expect(
      computeActivityXp(outing('run', 30, 3), { ...third, dayAlreadyActive: true }).weeklyBonus,
    ).toBe(false);
    // Moins de 10 minutes créditées : ce n'est pas un jour actif.
    expect(computeActivityXp(outing('run', 5, 1), third).weeklyBonus).toBe(false);
  });
});

describe('jours et semaines à l’heure française', () => {
  it('rattache une sortie au bon jour et au lundi de sa semaine', () => {
    // 23 h 30 UTC le 30 novembre = 0 h 30 le 1er décembre à Paris.
    expect(xpDay(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12-01');
    expect(xpWeek(new Date('2026-11-30T23:30:00Z'))).toBe('2026-11-30');
    // Dimanche 23 h 30 à Paris : encore la même semaine ; 0 h 30 lundi : la suivante.
    expect(xpWeek(new Date('2026-12-06T22:30:00Z'))).toBe('2026-11-30');
    expect(xpWeek(new Date('2026-12-06T23:30:00Z'))).toBe('2026-12-07');
  });
});
