import { describe, expect, it } from 'vitest';
import { seriesFixtureRecording } from '../../test/recordingFixture.js';
import type { Activity, CoordinatePair } from '../entities/activity.js';
import type { TrackPrivacy } from '../entities/player.js';
import fixture from './__fixtures__/activity-series.json' with { type: 'json' };
import { deviceBrand, followerTrace, friendActivityView } from './friendActivityView.js';
import { distanceMeters } from './homeZone.js';

const recording = seriesFixtureRecording(fixture.recording);
const coordinates = fixture.coordinates.map(([longitude, latitude]): CoordinatePair => [longitude, latitude]);

/** Série attendue par un ami : celle de la fixture commune, sans aucune position. */
const withoutPositions = (series: (number | null)[][][]) =>
  series.map((portion) => portion.map((point) => [...point.slice(0, 4), null, null]));

const SEED = '0d3c5a8e-41f2-4b7a-9c1e-6f2d8b4a7e19';
const shared = (maskMeters: TrackPrivacy['maskMeters']): TrackPrivacy => ({ visibility: 'followers', maskMeters, seed: SEED });

/** Sortie enregistrée par le téléphone sur le parcours de la fixture commune. */
const recorded: Activity = {
  id: '2b0f3a52-8a3e-4c1e-9d1c-0d6a3c9e8b11',
  playerId: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f',
  activityType: 'run',
  startedAt: new Date(recording.events[0].timestampMs),
  endedAt: new Date(recording.events[recording.events.length - 1].timestampMs),
  durationSeconds: 408,
  distanceMeters: 1279,
  elevationGainMeters: 3,
  coordinates,
  recording,
  xpEarned: 14,
  createdAt: new Date('2026-11-20T08:00:00Z'),
};

/** Séance importée d'une montre, sans tracé ni enregistrement. */
const imported: Activity = {
  id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  playerId: recorded.playerId,
  activityType: 'bike',
  startedAt: new Date('2026-11-21T07:00:00Z'),
  endedAt: new Date('2026-11-21T08:02:00Z'),
  durationSeconds: 3600,
  distanceMeters: 30_000,
  elevationGainMeters: 240,
  coordinates: [],
  external: { source: 'health-connect', id: 'hc-secret-42', deviceName: 'Garmin Forerunner 255' },
  createdAt: new Date('2026-11-21T08:05:00Z'),
};

describe('sortie vue par un ami', () => {
  it('liste blanche : ni tracé, ni enregistrement, ni identifiant de montre, ni détail du barème', () => {
    const view = friendActivityView(recorded);

    expect(Object.keys(view).sort()).toEqual([
      'activityType',
      'deviceName',
      'distanceMeters',
      'durationSeconds',
      'elapsedSeconds',
      'elevationGainMeters',
      'endedAt',
      'id',
      'origin',
      'series',
      'startedAt',
      'xpEarned',
    ]);
    expect(JSON.stringify(friendActivityView(imported))).not.toContain('hc-secret-42');
  });

  it('garde les statistiques enregistrées telles quelles', () => {
    expect(friendActivityView(recorded)).toMatchObject({
      id: recorded.id,
      activityType: 'run',
      startedAt: recorded.startedAt,
      endedAt: recorded.endedAt,
      durationSeconds: 408,
      distanceMeters: 1279,
      elevationGainMeters: 3,
      xpEarned: 14,
    });
  });

  it('série de l’enregistrement arrondie, sans aucune position (fixture commune)', () => {
    expect(friendActivityView(recorded).series).toEqual(withoutPositions(fixture.expected.series));
  });

  it('aucune position quand le joueur cache sa carte, quel que soit son rayon', () => {
    for (const maskMeters of [0, 200] as const) {
      const hidden: TrackPrivacy = { visibility: 'owner', maskMeters, seed: SEED };
      expect(friendActivityView(recorded, hidden).series).toEqual(withoutPositions(fixture.expected.series));
    }
  });

  it('carte montrée : positions hors des disques seulement, temps et distance repartant de zéro', () => {
    const { series } = friendActivityView(recorded, shared(100));
    const points = series.flat();
    // Disque de R décalé de R/2 au plus (#210) : rien de visible à moins de R/2 = 50 m.
    const [start, end] = [coordinates[0], coordinates[coordinates.length - 1]];
    const meters = ([longitude, latitude]: CoordinatePair, [lng, lat]: CoordinatePair) =>
      distanceMeters({ longitude, latitude }, { longitude: lng, latitude: lat });

    expect(points.length).toBeGreaterThan(0);
    expect(points[0].slice(0, 2)).toEqual([0, 0]);
    for (const point of points) {
      const position: CoordinatePair = [point[4]!, point[5]!];
      expect(meters(position, start)).toBeGreaterThanOrEqual(49.5);
      expect(meters(position, end)).toBeGreaterThanOrEqual(49.5);
    }
    // Rien ne trahit le réglage ni sa graine.
    expect(JSON.stringify(friendActivityView(recorded, shared(100)))).not.toContain(SEED);
  });

  it("carte montrée : masque aussi les extrémités de l'enregistrement quand le tracé en diffère", () => {
    // Un client qui enverrait un tracé décalé de 3,6 km ne doit pas découvrir le vrai départ.
    const elsewhere: Activity = {
      ...recorded,
      coordinates: coordinates.map(([longitude, latitude]): CoordinatePair => [longitude + 0.05, latitude]),
    };
    const [start, end] = [coordinates[0], coordinates[coordinates.length - 1]];
    const meters = ([longitude, latitude]: CoordinatePair, [lng, lat]: CoordinatePair) =>
      distanceMeters({ longitude, latitude }, { longitude: lng, latitude: lat });

    const points = friendActivityView(elsewhere, shared(100)).series.flat();
    expect(points.length).toBeGreaterThan(0);
    for (const point of points) {
      const position: CoordinatePair = [point[4]!, point[5]!];
      expect(meters(position, start)).toBeGreaterThanOrEqual(49.5);
      expect(meters(position, end)).toBeGreaterThanOrEqual(49.5);
    }
  });

  it('carte montrée sans masque : toute la série de la fixture, positions comprises', () => {
    expect(friendActivityView(recorded, shared(0)).series).toEqual(fixture.expected.series);
  });

  it('carte montrée mais presque tout masqué : série entière, sans aucune position', () => {
    expect(friendActivityView(recorded, shared(1000)).series).toEqual(withoutPositions(fixture.expected.series));
  });

  it('aperçu du propriétaire : null si la carte est cachée, sinon ce que voient les abonnés', () => {
    expect(followerTrace(recorded, undefined)).toBeNull();
    expect(followerTrace(recorded, { ...shared(200), visibility: 'owner' })).toBeNull();
    expect(followerTrace(recorded, shared(1000))).toEqual([]);

    const trace = followerTrace(recorded, shared(100))!;
    const positions = friendActivityView(recorded, shared(100)).series.flat().map((point) => [point[4], point[5]]);
    expect(trace.flat()).toEqual(positions);
  });

  it('sans enregistrement : série du tracé, sans position non plus', () => {
    const legacy: Activity = { ...recorded, recording: undefined };
    expect(friendActivityView(legacy).series).toEqual(withoutPositions(fixture.expected.coordinatesSeries));
  });

  it('sans GPS : série vide', () => {
    expect(friendActivityView(imported).series).toEqual([]);
  });

  it('durée écoulée : celle de l’enregistrement, sinon de la fin moins le début', () => {
    expect(friendActivityView(recorded).elapsedSeconds).toBe(recording.elapsedDurationMs / 1000);
    expect(friendActivityView(imported).elapsedSeconds).toBe(3720);
  });

  it('origine : montre, simulation ou téléphone', () => {
    expect(friendActivityView(imported)).toMatchObject({ origin: 'watch', deviceName: 'Garmin' });
    expect(friendActivityView(recorded)).toMatchObject({ origin: 'phone', deviceName: null });

    const simulated: Activity = {
      ...recorded,
      recording: {
        ...recording,
        samples: recording.samples.map((sample, index) =>
          index === 3 ? { ...sample, source: 'simulation' } : sample,
        ),
      },
    };
    expect(friendActivityView(simulated).origin).toBe('simulation');
  });

  it('montre : la marque seule, jamais le nom donné à l’appareil', () => {
    const named: Activity = { ...imported, external: { source: 'apple-health', id: 'hk-1', deviceName: 'Apple Watch de Marie' } };
    expect(friendActivityView(named).deviceName).toBe('Apple Watch');
    expect(JSON.stringify(friendActivityView(named))).not.toContain('Marie');

    expect(deviceBrand('Garmin Forerunner 255')).toBe('Garmin');
    expect(deviceBrand("Marie's Apple Watch")).toBe('Apple Watch');
    expect(deviceBrand('Galaxy Watch6 Classic')).toBe('Samsung Galaxy Watch');
    expect(deviceBrand('Pixel Watch / Fitbit')).toBe('Pixel Watch / Fitbit');
    expect(deviceBrand('iPhone de Marie')).toBeNull();
    expect(deviceBrand('Montre de Marie')).toBeNull();
    expect(deviceBrand(undefined)).toBeNull();
  });

  it('XP inconnue : null', () => {
    expect(friendActivityView({ ...imported, xpEarned: undefined }).xpEarned).toBeNull();
    expect(friendActivityView({ ...imported, xpEarned: 0 }).xpEarned).toBe(0);
  });
});
