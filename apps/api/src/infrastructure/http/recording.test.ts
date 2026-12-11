import { describe, expect, it } from 'vitest';
import { appWithPlayer } from '../../test/testApp.js';
import { recordedActivity } from '../../test/recordingFixture.js';
import type { CreateActivityInput } from '../../core/entities/activity.js';
import { readFileSync } from 'node:fs';

const corruptions: [string, (input: CreateActivityInput) => void][] = [
  [
    'latitude',
    (i) => {
      i.recording!.samples[0].latitude = 91;
    },
  ],
  [
    'point in pause',
    (i) => {
      i.recording!.samples[2].timestampMs = 105000;
    },
  ],
  [
    'invalid active duration',
    (i) => {
      i.recording!.activeDurationMs = 10000;
    },
  ],
  [
    'duplicate index',
    (i) => {
      i.recording!.segments[1].sampleIndices = [1, 2];
    },
  ],
];

describe('recording HTTP round-trip', () => {
  it('downloads the owner’s GPS course as a private GPX attachment', async () => {
    const { app, headers } = await appWithPlayer();
    try {
      const input = recordedActivity();
      input.recording!.samples[0].altitudeMeters = 0;
      input.recording!.samples[1].altitudeMeters = null;
      const created = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers,
        payload: input,
      });
      expect(created.statusCode).toBe(201);
      const url = `/api/activities/${created.json().activityId}/gpx`;
      const response = await app.inject({ url, headers });
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('application/gpx+xml');
      expect(response.headers['content-disposition']).toBe('attachment; filename="course.gpx"');
      expect(response.body.match(/<trkseg>/g)).toHaveLength(1);
      expect(response.body.match(/<ele>/g)).toHaveLength(1);
      expect(response.body).toContain('<ele>0</ele><time>1970-01-01T00:01:41.000Z</time>');
      expect(response.body).not.toContain('1970-01-01T00:01:47.000Z');
      expect((await app.inject({ url })).statusCode).toBe(401);
      const otherToken = app.jwt.sign({ sub: 'other-player' });
      expect(
        (await app.inject({ url, headers: { authorization: `Bearer ${otherToken}` } })).statusCode,
      ).toBe(404);
    } finally {
      await app.close();
    }
  });

  it.each(['legacy', 'simulation', 'paused'] as const)(
    'handles a %s course when exporting GPX',
    async (kind) => {
      const { app, headers } = await appWithPlayer();
      try {
        const input = recordedActivity();
        const recording = input.recording!;
        if (kind === 'legacy') {
          delete input.recording;
        } else if (kind === 'simulation') {
          for (const sample of recording.samples) sample.source = 'simulation';
        } else {
          recording.samples[3].horizontalAccuracyMeters = 5;
          recording.samples[3].latitude = 49.00001;
          recording.segments[1].sampleIndices.push(3);
          input.coordinates.push([2, 49.00001]);
        }

        const created = await app.inject({ method: 'POST', url: '/api/activities', headers, payload: input });
        expect(created.statusCode).toBe(201);
        const response = await app.inject({ url: `/api/activities/${created.json().activityId}/gpx`, headers });
        expect(response.statusCode).toBe(kind === 'paused' ? 200 : 422);
        if (kind === 'paused') {
          expect(response.body.match(/<trkseg>/g)).toHaveLength(2);
          expect(response.body).toContain('</trkseg>\n<trkseg><trkpt lat="49"');
        }
      } finally {
        await app.close();
      }
    },
  );

  it('accepts the documented mobile wire fixture', async () => {
    const { app, headers } = await appWithPlayer();
    try {
      const payload = JSON.parse(
        readFileSync('../../docs/api/recording.example.json', 'utf8'),
      ) as Record<string, unknown>;
      const response = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers,
        payload,
      });
      expect(response.statusCode).toBe(201);
      const detail = await app.inject({
        method: 'GET',
        url: `/api/activities/${response.json().activityId}`,
        headers,
      });
      expect(detail.json().recording).toEqual(recordedActivity().recording);
    } finally {
      await app.close();
    }
  });

  it('accepts a body above the old 1 MiB limit but rejects above 32 MiB', async () => {
    const { app, headers } = await appWithPlayer();
    try {
      const input = recordedActivity();
      const response = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers,
        payload: {
          ...input,
          startedAt: input.startedAt.toISOString(),
          endedAt: input.endedAt.toISOString(),
          padding: 'x'.repeat(1024 * 1024 + 1),
        },
      });
      expect(response.statusCode).toBe(201);
      const tooLarge = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers: {
          ...headers,
          'content-type': 'application/json',
          'content-length': String(32 * 1024 * 1024 + 1),
        },
        payload: '{}',
      });
      expect(tooLarge.statusCode).toBe(413);
    } finally {
      await app.close();
    }
  });
  it('garde l’enregistrement complet dans le détail, mais pas dans la liste', async () => {
    const { app, headers } = await appWithPlayer();
    try {
      const input = recordedActivity();
      const response = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers,
        payload: {
          ...input,
          startedAt: input.startedAt.toISOString(),
          endedAt: input.endedAt.toISOString(),
        },
      });
      expect(response.statusCode).toBe(201);
      const detail = await app.inject({
        method: 'GET',
        url: `/api/activities/${response.json().activityId}`,
        headers,
      });
      expect(detail.json().recording).toEqual(input.recording);
      const history = await app.inject({
        method: 'GET',
        url: '/api/activities/me',
        headers,
      });
      // Un point par seconde : l'enregistrement brut alourdirait chaque sortie de la liste.
      const [listed] = history.json().activities;
      expect(listed.id).toBe(response.json().activityId);
      expect(listed).not.toHaveProperty('recording');
      expect(listed.coordinates).toEqual(detail.json().coordinates);
    } finally {
      await app.close();
    }
  });
  it.each(corruptions)(
    'rejects %s without awarding XP',
    async (_name, corrupt) => {
      const { app, headers } = await appWithPlayer();
      try {
        const profile = (
          await app.inject({ method: 'GET', url: '/api/players/me', headers })
        ).json();
        const input = recordedActivity();
        corrupt(input);
        const response = await app.inject({
          method: 'POST',
          url: '/api/activities',
        headers,
          payload: {
            ...input,
            startedAt: input.startedAt.toISOString(),
            endedAt: input.endedAt.toISOString(),
          },
        });
        expect(response.statusCode).toBe(400);
        expect(
          (await app.inject({ method: 'GET', url: '/api/players/me', headers })).json(),
        ).toEqual(profile);
      } finally {
        await app.close();
      }
    },
  );
});
