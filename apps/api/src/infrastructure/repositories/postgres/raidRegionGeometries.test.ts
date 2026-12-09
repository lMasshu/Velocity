import { describe, expect, it } from 'vitest';
import { regions } from '../../../core/services/regions.js';
import { raidRegionGeometries } from './raidRegionGeometries.js';

describe('raidRegionGeometries', () => {
  it('couvre exactement les régions du core, sous le même nom', () => {
    // La source géographique écrit l'apostrophe droite ; le core, l'apostrophe typographique.
    expect(raidRegionGeometries.map(({ code, name }) => ({ code, name: name.replaceAll("'", '’') })))
      .toEqual(regions.map(({ code, name }) => ({ code, name })));
  });
});
