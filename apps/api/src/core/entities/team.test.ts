import { describe, expect, it } from 'vitest';
import { isValidTeamName, normalizeTeamName } from './team.js';

describe('nom d’équipe', () => {
  it('accepte 3 à 40 caractères après trim', () => {
    expect(normalizeTeamName('  Les Foulées  ')).toBe('Les Foulées');
    expect(normalizeTeamName('abc')).toBe('abc');
    expect(normalizeTeamName('x'.repeat(40))).toBe('x'.repeat(40));
  });

  it('refuse un nom trop court ou trop long une fois les espaces retirés', () => {
    expect(normalizeTeamName('  ab  ')).toBeNull();
    expect(normalizeTeamName('   ')).toBeNull();
    expect(normalizeTeamName('x'.repeat(41))).toBeNull();
  });

  it('compte les caractères comme char_length de PostgreSQL', () => {
    // Une émoticône vaut deux unités UTF-16 mais un seul caractère pour PostgreSQL.
    expect(normalizeTeamName('🏃🏃')).toBeNull();
    expect(normalizeTeamName('🏃🏃🏃')).toBe('🏃🏃🏃');
    expect(normalizeTeamName('🏃'.repeat(40))).toBe('🏃'.repeat(40));
    expect(normalizeTeamName('🏃'.repeat(41))).toBeNull();
  });

  it('refuse les caractères de contrôle', () => {
    expect(normalizeTeamName('Les\nFoulées')).toBeNull();
    expect(normalizeTeamName('Les\tFoulées')).toBeNull();
    expect(normalizeTeamName('Les\u0000Foulées')).toBeNull();
    expect(normalizeTeamName('Les\u007fFoulées')).toBeNull();
  });

  it('exige un nom déjà normalisé', () => {
    expect(isValidTeamName('Les Foulées')).toBe(true);
    expect(isValidTeamName(' Les Foulées')).toBe(false);
  });
});
