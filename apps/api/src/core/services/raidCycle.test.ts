import { describe, expect, it } from 'vitest';
import { raidCycleAt } from './raidCycle.js';

describe('raidCycleAt', () => {
  it('uses Paris midnight and preserves the spring clock change', () => {
    const cycle = raidCycleAt(new Date('2026-03-29T22:00:00Z'), 'regional');
    expect(cycle.opensAt.toISOString()).toBe('2026-03-29T22:00:00.000Z');
    expect(cycle.closesAt.toISOString()).toBe('2026-04-05T22:00:00.000Z');
    expect(raidCycleAt(new Date(cycle.opensAt.getTime() - 1), 'regional').opensAt.toISOString())
      .toBe('2026-03-22T23:00:00.000Z');
  });

  it('renews the national cycle at the first of January in Paris', () => {
    const cycle = raidCycleAt(new Date('2026-12-31T23:00:00Z'), 'national');
    expect(cycle.opensAt.toISOString()).toBe('2026-12-31T23:00:00.000Z');
    expect(cycle.closesAt.toISOString()).toBe('2027-01-31T23:00:00.000Z');
  });
});
