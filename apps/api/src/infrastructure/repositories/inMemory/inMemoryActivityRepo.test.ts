import { expect, it } from 'vitest';
import { recordedActivity } from '../../../test/recordingFixture.js';
import { InMemoryActivityRepository } from './inMemoryActivityRepo.js';

it('isolates saved data, returned data and subsequent readers', async () => {
  const repo = new InMemoryActivityRepository();
  const input = {
    ...recordedActivity(),
    id: 'recorded',
    privacyRadiusMeters: 200,
    createdAt: new Date(110000),
    elevationGainMeters: 1,
  };
  const saved = await repo.create(input);
  input.recording!.samples[0].latitude = 0;
  saved.recording!.segments[0].sampleIndices.push(99);
  saved.startedAt.setTime(0);
  const detail = (await repo.findById(input.id))!;
  expect(detail.recording!.samples[0].latitude).toBe(48);
  expect(detail.recording!.segments[0].sampleIndices).toEqual([0, 1]);
  expect(detail.startedAt.getTime()).toBe(100000);
  detail.recording!.events[0].timestampMs = 1;
  const list = await repo.findByPlayerId(input.playerId);
  expect(list[0]).not.toHaveProperty('recording');
  list[0].coordinates.length = 0;
  const stored = (await repo.findById(input.id))!;
  expect(stored.coordinates).toHaveLength(3);
  expect(stored.recording!.events[0].timestampMs).toBe(100000);
  expect(stored.recording!.samples).toHaveLength(4);
});

it('retrouve une séance importée par sa référence externe, pour ce joueur uniquement', async () => {
  const repo = new InMemoryActivityRepository();
  const external = { source: 'health-connect' as const, id: 'hc-1' };
  await repo.create({
    ...recordedActivity(),
    id: 'imported',
    external,
    privacyRadiusMeters: 200,
    createdAt: new Date(110000),
    elevationGainMeters: 0,
  });
  const playerId = recordedActivity().playerId;

  expect((await repo.findByExternalRef(playerId, external))?.id).toBe(
    'imported',
  );
  expect(
    await repo.findByExternalRef(playerId, { ...external, id: 'hc-2' }),
  ).toBeNull();
  expect(
    await repo.findByExternalRef(playerId, { ...external, source: 'apple-health' }),
  ).toBeNull();
  expect(await repo.findByExternalRef('someone-else', external)).toBeNull();
});

it('ne change le rayon de confidentialité que pour le propriétaire de la sortie', async () => {
  const repo = new InMemoryActivityRepository();
  const saved = await repo.create({
    ...recordedActivity(),
    id: 'private-run',
    elevationGainMeters: 1,
    privacyRadiusMeters: 200,
    createdAt: new Date(110000),
  });

  expect(await repo.updatePrivacyRadius('someone-else', saved.id, 0)).toBe(false);
  expect(await repo.updatePrivacyRadius(saved.playerId, 'unknown', 0)).toBe(false);
  expect((await repo.findById(saved.id))?.privacyRadiusMeters).toBe(200);

  expect(await repo.updatePrivacyRadius(saved.playerId, saved.id, 1000)).toBe(true);
  expect((await repo.findById(saved.id))?.privacyRadiusMeters).toBe(1000);
  // La copie renvoyée plus tôt n'est pas touchée.
  expect(saved.privacyRadiusMeters).toBe(200);
});
