import { describe, expect, it } from 'vitest';
import { MAX_SPEED_KMH } from '../entities/activity.js';
import {
  BLOCKS_ALERT_THRESHOLD,
  XP_24H_SPIKE_THRESHOLD,
  buildSuspectSignals,
  greyZoneThresholdKmh,
} from './adminSuspectRules.js';

describe('adminSuspectRules', () => {
  it('dérive la zone grise directement depuis MAX_SPEED_KMH', () => {
    expect(greyZoneThresholdKmh('run')).toBeCloseTo(MAX_SPEED_KMH.run * 0.7, 1);
    expect(greyZoneThresholdKmh('bike')).toBeCloseTo(MAX_SPEED_KMH.bike * 0.7, 1);
    expect(greyZoneThresholdKmh('cross-country-ski')).toBeCloseTo(
      MAX_SPEED_KMH['cross-country-ski'] * 0.7,
      1,
    );
  });

  it('ignore une sortie normale ou trop courte sous le seuil de zone grise', () => {
    const suspects = buildSuspectSignals({
      speedAnomalies: [
        {
          activityId: 'act-1',
          playerId: 'p-1',
          username: 'coureur_normal',
          level: 5,
          accountStatus: 'active',
          activityType: 'run',
          distanceMeters: 5000,
          durationSeconds: 1800,
          speedKmh: 10,
          startedAt: '2026-12-01T10:00:00Z',
          externalSource: null,
        },
        {
          activityId: 'act-short',
          playerId: 'p-2',
          username: 'sprint_court',
          level: 3,
          accountStatus: 'active',
          activityType: 'run',
          distanceMeters: 800,
          durationSeconds: 100,
          speedKmh: 28.8, // < 5 min et < 1 km, sous MAX_SPEED_KMH
          startedAt: '2026-12-01T10:00:00Z',
          externalSource: null,
        },
      ],
      rejectionBursts: [],
      xpSpikes: [],
      flaggedAccounts: [],
    });

    expect(suspects).toHaveLength(0);
  });

  it('passe en priorité élevée un joueur qui cumule des rejets AntiCheat ou 2 sorties en zone grise', () => {
    const suspects = buildSuspectSignals({
      speedAnomalies: [
        {
          activityId: 'act-1',
          playerId: 'p-1',
          username: 'bolt_gps',
          level: 12,
          accountStatus: 'active',
          activityType: 'run',
          distanceMeters: 5000,
          durationSeconds: 600,
          speedKmh: 30,
          startedAt: '2026-12-01T10:00:00Z',
          externalSource: null,
        },
        {
          activityId: 'act-2',
          playerId: 'p-1',
          username: 'bolt_gps',
          level: 12,
          accountStatus: 'active',
          activityType: 'run',
          distanceMeters: 5000,
          durationSeconds: 580,
          speedKmh: 31,
          startedAt: '2026-12-02T10:00:00Z',
          externalSource: null,
        },
      ],
      rejectionBursts: [
        {
          playerId: 'p-2',
          username: 'testeur_spoof',
          level: 4,
          accountStatus: 'active',
          rejectionsLast7d: 7,
          lastReason: 'Excessive speed: 60.0 km/h exceeds maximum plausible limit',
        },
      ],
      xpSpikes: [],
      flaggedAccounts: [],
    });

    expect(suspects).toHaveLength(2);
    expect(suspects.every((s) => s.severity === 'high')).toBe(true);
    expect(suspects.find((s) => s.playerId === 'p-1')?.level).toBe(12);
    const spoof = suspects.find((s) => s.playerId === 'p-2');
    expect(spoof?.rejectionsLast7d).toBe(7);
    expect(spoof?.flags[0]).toMatch(/7 rejets AntiCheat/);
  });

  it('classe hors plafond, pics XP, signalements triche et blocages par sévérité décroissante', () => {
    const suspects = buildSuspectSignals({
      speedAnomalies: [
        {
          activityId: 'act-over',
          playerId: 'p-hard',
          username: 'avion_run',
          level: 2,
          accountStatus: 'active',
          activityType: 'run',
          distanceMeters: 2000,
          durationSeconds: 120,
          speedKmh: 60, // > MAX_SPEED_KMH.run (35)
          startedAt: '2026-12-01T08:00:00Z',
          externalSource: 'health-connect',
        },
      ],
      rejectionBursts: [],
      xpSpikes: [
        {
          playerId: 'p-xp-med',
          username: 'grind_med',
          level: 8,
          accountStatus: 'active',
          xpLast24h: XP_24H_SPIKE_THRESHOLD,
        },
        {
          playerId: 'p-xp-high',
          username: 'grind_high',
          level: 15,
          accountStatus: 'active',
          xpLast24h: XP_24H_SPIKE_THRESHOLD * 2,
        },
      ],
      flaggedAccounts: [
        {
          playerId: 'p-cheat',
          username: 'tricheur_signale',
          level: 6,
          accountStatus: 'active',
          cheatingReports: 2,
          blocksReceived: BLOCKS_ALERT_THRESHOLD,
        },
        {
          playerId: 'p-blocks',
          username: 'compte_bloque',
          level: 3,
          accountStatus: 'active',
          cheatingReports: 0,
          blocksReceived: BLOCKS_ALERT_THRESHOLD,
        },
      ],
    });

    expect(suspects.map((s) => s.playerId)).toEqual([
      'p-cheat',
      'p-hard',
      'p-xp-high',
      'p-xp-med',
      'p-blocks',
    ]);
    expect(suspects[0].severity).toBe('high');
    expect(suspects[0].flags).toHaveLength(2);
    expect(suspects[1].flags[0]).toMatch(/Hors plafond AntiCheat/);
    expect(suspects[3].severity).toBe('medium');
    expect(suspects[4].severity).toBe('medium');
  });
});
