import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { InMemoryActivityRepository } from '../repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryNotificationRepository } from '../repositories/inMemory/inMemoryNotificationRepo.js';
import { InMemoryPlayerRepository } from '../repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemoryAuthChallengeRepository } from '../repositories/inMemory/inMemoryAuthChallengeRepo.js';
import { InMemorySocialRepository } from '../repositories/inMemory/inMemorySocialRepo.js';
import type { IGoogleIdentityVerifier } from '../../core/services/authService.js';
import {
  accountsBySanction,
  HIDDEN_SANCTIONS,
  SANCTION_KEYS,
  sanctionFor,
  type SanctionKey,
} from '../../test/accountSanctions.js';
import { distanceMeters } from '../../core/services/homeZone.js';
import { buildTestApp, registerPlayer, type TestSession } from '../../test/testApp.js';

describe('Fastify REST API', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp();
  }, 15000);

  afterAll(async () => {
    await app.close();
  });

  it('GET /health returns status ok', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'ok', service: 'velocity-api' });
  });

  it('refuse de démarrer sans secret de session suffisamment long', async () => {
    await expect(buildApp({ jwtSecret: 'court' })).rejects.toThrow(/jwtSecret/);
  });

  describe('inscription', () => {
    it('crée le compte, renvoie une session et ne divulgue jamais le hash', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email: '  Lea@Example.com ', password: 'Trail-running-42!', username: 'Lea_Trail' },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.token).toEqual(expect.any(String));
      expect(body.player).toMatchObject({
        email: 'lea@example.com',
        username: 'Lea_Trail',
        level: 1,
        experience: 0,
        hasPassword: true,
        googleLinked: false,
      });
      expect(response.body).not.toMatch(/scrypt|passwordHash|password_hash/);
    });

    it('refuse un e-mail déjà utilisé, quelle que soit la casse', async () => {
      await registerPlayer(app, { email: 'dup@example.com' });
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email: 'DUP@example.com', password: 'Motdepasse-solide1!', username: 'autre_pseudo' },
      });
      expect(response.statusCode).toBe(409);
      expect(response.json().error).toMatch(/e-mail/);
    });

    it('refuse un pseudo déjà pris', async () => {
      await registerPlayer(app, { username: 'Pseudo_Unique' });
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email: 'pseudo2@example.com', password: 'Motdepasse-solide1!', username: 'Pseudo_Unique' },
      });
      expect(response.statusCode).toBe(409);
      expect(response.json().error).toMatch(/pseudo/);
    });

    it.each([
      [{ email: 'pas-un-email', password: 'Motdepasse-solide1!', username: 'valide' }, /E-mail invalide/],
      [{ email: 'court@example.com', password: 'Court1!', username: 'valide' }, /12 caractères/],
      [{ email: 'court@example.com', password: 'sansmajuscule12!', username: 'valide' }, /majuscule/],
      [{ email: 'court@example.com', password: 'SANSMINUSCULE12!', username: 'valide' }, /minuscule/],
      [{ email: 'court@example.com', password: 'SansChiffres!!', username: 'valide' }, /chiffre/],
      [{ email: 'court@example.com', password: 'SansSpecial1234', username: 'valide' }, /spécial/],
      [{ email: 'court@example.com', password: '        ', username: 'valide' }, /vide|caractères/],
      [{ email: 'court@example.com', password: 'Motdepasse-solide1!', username: 'a b' }, /pseudo/i],
    ])('valide les champs (%o)', async (payload, message) => {
      const response = await app.inject({ method: 'POST', url: '/api/auth/register', payload });
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toMatch(message);
    });
  });

  describe('connexion', () => {
    it('connecte avec le bon mot de passe, e-mail insensible à la casse', async () => {
      await registerPlayer(app, { email: 'login@example.com', password: 'Bon-mot-de-passe1!' });

      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'LOGIN@example.com', password: 'Bon-mot-de-passe1!' },
      });

      expect(response.statusCode).toBe(200);
      const me = await app.inject({
        method: 'GET',
        url: '/api/players/me',
        headers: { authorization: `Bearer ${response.json().token}` },
      });
      expect(me.json().email).toBe('login@example.com');
    });

    it('renvoie le même message pour un mauvais mot de passe et un e-mail inconnu', async () => {
      await registerPlayer(app, { email: 'secret@example.com', password: 'Bon-mot-de-passe1!' });

      const wrongPassword = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'secret@example.com', password: 'Mauvais-mot-de-passe1!' },
      });
      const unknownEmail = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'inconnu@example.com', password: 'Bon-mot-de-passe1!' },
      });

      expect(wrongPassword.statusCode).toBe(401);
      expect(unknownEmail.statusCode).toBe(401);
      expect(wrongPassword.json()).toEqual(unknownEmail.json());
    });

    it('limite les tentatives de connexion par minute', async () => {
      const limited = await buildTestApp({ authRateLimitPerMinute: 2 });
      try {
        const attempt = () =>
          limited.inject({
            method: 'POST',
            url: '/api/auth/login',
            payload: { email: 'x@example.com', password: 'nimportequoi' },
          });
        expect((await attempt()).statusCode).toBe(401);
        expect((await attempt()).statusCode).toBe(401);
        expect((await attempt()).statusCode).toBe(429);
      } finally {
        await limited.close();
      }
    });
  });

  describe('routes protégées', () => {
    it.each([
      ['GET', '/api/players/me'],
      ['GET', '/api/activities/me'],
      ['POST', '/api/activities'],
    ] as const)('%s %s exige une session', async (method, url) => {
      const response = await app.inject({ method, url, payload: method === 'POST' ? {} : undefined });
      expect(response.statusCode).toBe(401);
    });

    it('refuse un jeton forgé ou signé avec un autre secret', async () => {
      const forgedPayload = Buffer.from(JSON.stringify({ sub: 'someone' })).toString('base64url');
      const other = await buildApp({ jwtSecret: 'un-autre-secret-de-plus-de-32-caracteres' });
      const otherToken = other.jwt.sign({ sub: 'someone' });
      await other.close();

      for (const token of [`eyJhbGciOiJub25lIn0.${forgedPayload}.`, otherToken]) {
        const response = await app.inject({
          method: 'GET',
          url: '/api/players/me',
          headers: { authorization: `Bearer ${token}` },
        });
        expect(response.statusCode).toBe(401);
      }
    });

    it('ne laisse pas un joueur lire l’activité d’un autre', async () => {
      const owner = await registerPlayer(app);
      const intruder = await registerPlayer(app);
      const created = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers: owner.headers,
        payload: {
          activityType: 'run',
          startedAt: '2026-11-07T10:00:00.000Z',
          endedAt: '2026-11-07T10:30:00.000Z',
          durationSeconds: 1800,
          distanceMeters: 5000,
        },
      });

      const response = await app.inject({
        method: 'GET',
        url: `/api/activities/${created.json().activityId}`,
        headers: intruder.headers,
      });
      expect(response.statusCode).toBe(404);
    });

    it('GET /api/players/:id ne renvoie que le profil public', async () => {
      const session = await registerPlayer(app, { email: 'public@example.com' });
      const response = await app.inject({ method: 'GET', url: `/api/players/${session.playerId}` });
      expect(response.statusCode).toBe(200);
      expect(response.json()).not.toHaveProperty('email');
      expect(response.body).not.toMatch(/public@example\.com|scrypt/);
    });
  });

  it('POST /api/activities enregistre la sortie, crédite l’XP et l’ajoute à l’historique', async () => {
    const { headers } = await registerPlayer(app);
    const response = await app.inject({
      method: 'POST',
      url: '/api/activities',
      headers,
      payload: {
        activityType: 'run',
        startedAt: '2026-11-07T10:00:00.000Z',
        endedAt: '2026-11-07T10:30:00.000Z',
        durationSeconds: 1800,
        distanceMeters: 5000,
        elevationGainMeters: 40,
        coordinates: [
          [2.3522, 48.8566],
          [2.353, 48.8575],
        ],
      },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.xpEarned).toBe(60); // 30 min actives × 2 XP ; pas de bonus de D+ sur route
    expect(body.totalExperience).toBe(60);
    expect(body.previousLevel).toBe(1);
    expect(body.newLevel).toBe(1);

    const listRes = await app.inject({ method: 'GET', url: '/api/activities/me', headers });
    expect(listRes.json().activities).toHaveLength(1);
    expect(listRes.json().activities[0].distanceMeters).toBe(5000);
    expect(listRes.json().activities[0].xpEarned).toBe(60);
  });

  it('borne les coordonnées d’une sortie sans enregistrement à 100 000 points', async () => {
    const { headers } = await registerPlayer(app);
    const save = (length: number) => app.inject({
      method: 'POST',
      url: '/api/activities',
      headers,
      payload: {
        activityType: 'run',
        startedAt: '2026-11-07T10:00:00.000Z',
        endedAt: '2026-11-07T10:30:00.000Z',
        durationSeconds: 1800,
        distanceMeters: 900,
        coordinates: Array.from({ length }, (_, i) => [2.3522 + i * 0.0000001, 48.8566]),
      },
    });

    expect((await save(100_000)).statusCode).toBe(201);
    expect((await save(100_001)).statusCode).toBe(400);
  });

  it('enregistre le sport pratiqué, visible sur le profil public, et refuse un sport inconnu', async () => {
    const moi = await registerPlayer(app);
    const autre = await registerPlayer(app);
    const set = (practicedSport: unknown) =>
      app.inject({
        method: 'PUT',
        url: '/api/players/me/practiced-sport',
        headers: moi.headers,
        payload: { practicedSport },
      });

    const me = await app.inject({ method: 'GET', url: '/api/players/me', headers: moi.headers });
    expect(me.json().practicedSport).toBeNull();

    const updated = await set('triathlon');
    expect(updated.statusCode).toBe(200);
    expect(updated.json().practicedSport).toBe('triathlon');

    const seen = await app.inject({
      method: 'GET',
      url: `/api/players/${me.json().id}`,
      headers: autre.headers,
    });
    expect(seen.json()).toMatchObject({ practicedSport: 'triathlon' });
    expect(seen.json()).not.toHaveProperty('email');

    expect((await set('curling')).statusCode).toBe(400);
    expect((await set(null)).json().practicedSport).toBeNull();
    const anonymous = await app.inject({
      method: 'PUT',
      url: '/api/players/me/practiced-sport',
      payload: { practicedSport: 'trail' },
    });
    expect(anonymous.statusCode).toBe(401);
  });

  it('enregistre une sortie de trail avec son bonus de dénivelé', async () => {
    const { headers } = await registerPlayer(app);
    const response = await app.inject({
      method: 'POST',
      url: '/api/activities',
      headers,
      payload: {
        activityType: 'trail',
        startedAt: '2026-11-07T10:00:00.000Z',
        endedAt: '2026-11-07T11:00:00.000Z',
        durationSeconds: 3600,
        distanceMeters: 9000,
        elevationGainMeters: 450,
        coordinates: [],
      },
    });
    expect(response.statusCode).toBe(201);
    // 60 min × 2 XP + 45 XP de dénivelé.
    expect(response.json().xpEarned).toBe(165);
  });

  it('crédite chaque minute sans réduction et verse le bonus de régularité au 3e jour actif', async () => {
    const { headers } = await registerPlayer(app);
    // Semaine du lundi 30 novembre 2026 ; course à 10 km/h, sans dénivelé.
    const run = (startedAt: string, minutes: number) =>
      app.inject({
        method: 'POST',
        url: '/api/activities',
        headers,
        payload: {
          activityType: 'run',
          startedAt,
          endedAt: new Date(Date.parse(startedAt) + minutes * 60_000).toISOString(),
          durationSeconds: minutes * 60,
          distanceMeters: minutes * 166,
          coordinates: [],
        },
      });
    const xp = async (startedAt: string, minutes: number) =>
      (await run(startedAt, minutes)).json().xpEarned;

    expect(await xp('2026-11-30T09:00:00.000Z', 60)).toBe(120); // lundi matin
    expect(await xp('2026-11-30T17:00:00.000Z', 30)).toBe(60); // lundi soir : sans réduction
    expect(await xp('2026-12-01T09:00:00.000Z', 30)).toBe(60); // mardi
    expect(await xp('2026-12-02T09:00:00.000Z', 30)).toBe(160); // mercredi : +100 de régularité
    expect(await xp('2026-12-03T09:00:00.000Z', 30)).toBe(60); // bonus déjà versé cette semaine

    const player = await app.inject({ method: 'GET', url: '/api/players/me', headers });
    expect(player.json().experience).toBe(460);
  });

  it('rejoue deux envois concurrents du même enregistrement sans dupliquer la course ni son XP', async () => {
    const { headers } = await registerPlayer(app);
    const payload = {
      clientActivityId: '8aaa4c3e-7cf4-437f-8d95-e55f01d3dddd',
      activityType: 'run', startedAt: '2026-11-07T10:00:00.000Z',
      endedAt: '2026-11-07T10:30:00.000Z', durationSeconds: 1800,
      distanceMeters: 5000, coordinates: [[2.3522, 48.8566], [2.353, 48.8575]],
    };
    const send = () => app.inject({ method: 'POST', url: '/api/activities', headers, payload });
    const results = await Promise.all([send(), send()]);
    expect(results.map((response) => response.statusCode)).toEqual([201, 201]);
    expect(results.map((response) => response.json().activityId)).toEqual([payload.clientActivityId, payload.clientActivityId]);
    expect(results.map((response) => response.json().xpEarned).sort((a, b) => a - b)).toEqual([0, 60]);
    const list = await app.inject({ method: 'GET', url: '/api/activities/me', headers });
    expect(list.json().activities).toHaveLength(1);
  });

  it('crédite une seule fois les XP après un échec du premier crédit', async () => {
    const playerRepo = new InMemoryPlayerRepository();
    const retryApp = await buildTestApp({ playerRepo });
    try {
      const { headers } = await registerPlayer(retryApp);
      vi.spyOn(playerRepo, 'addExperience').mockRejectedValueOnce(new Error('Crédit indisponible'));
      const send = () => retryApp.inject({
        method: 'POST',
        url: '/api/activities',
        headers,
        payload: {
          clientActivityId: '8aaa4c3e-7cf4-437f-8d95-e55f01d3dddd',
          activityType: 'run',
          startedAt: '2026-11-07T10:00:00.000Z',
          endedAt: '2026-11-07T10:30:00.000Z',
          durationSeconds: 1800,
          distanceMeters: 5000,
          coordinates: [],
        },
      });

      const failed = await send();
      expect(failed.statusCode).toBe(500);
      expect(failed.json()).toEqual({ error: 'Impossible d’enregistrer la course pour le moment.' });
      const retry = await send();
      expect(retry.statusCode).toBe(201);
      expect(retry.json()).toMatchObject({ xpEarned: 60, totalExperience: 60 });
      expect((await send()).json()).toMatchObject({ xpEarned: 0, totalExperience: 60 });
      const list = await retryApp.inject({ method: 'GET', url: '/api/activities/me', headers });
      expect(list.json().activities).toHaveLength(1);
    } finally {
      await retryApp.close();
    }
  });

  it('POST /api/activities rejects invalid velocity payloads', async () => {
    const { headers } = await registerPlayer(app);
    const response = await app.inject({
      method: 'POST',
      url: '/api/activities',
      headers,
      payload: {
        activityType: 'run',
        startedAt: '2026-11-07T10:00:00.000Z',
        endedAt: '2026-11-07T10:01:00.000Z',
        durationSeconds: 60,
        distanceMeters: 10000, // 600 km/h
        coordinates: [],
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe('ACTIVITY_REJECTED');
    expect(response.json().error).toMatch(/speed|vitesse|anti-cheat/i);
  });

  it.each([
    ['un dénivelé négatif', { elevationGainMeters: -5 }],
    ['une longitude hors bornes', { coordinates: [[200, 49.9], [2.3, 49.9]] }],
    ['une latitude hors bornes', { coordinates: [[2.3, 49.9], [2.3, 91]] }],
  ])('POST /api/activities refuse %s avant la base (400, pas 500)', async (_label, invalid) => {
    const { headers } = await registerPlayer(app);
    const response = await app.inject({
      method: 'POST',
      url: '/api/activities',
      headers,
      payload: {
        activityType: 'run',
        startedAt: '2026-11-07T10:00:00.000Z',
        endedAt: '2026-11-07T11:00:00.000Z',
        durationSeconds: 3600,
        distanceMeters: 10_000,
        ...invalid,
      },
    });

    expect(response.statusCode).toBe(400);
  });

  describe('GET /api/activities/me/summary (statistiques par période)', () => {
    const run = (startedAt: string) => ({
      activityType: 'run',
      startedAt,
      endedAt: new Date(Date.parse(startedAt) + 1800_000).toISOString(),
      durationSeconds: 1800,
      distanceMeters: 5000,
      coordinates: [
        [2.35, 48.85],
        [2.36, 48.86],
      ],
    });

    it('renvoie les sorties de la période, sans tracé ni enregistrement, la plus récente en premier', async () => {
      const { headers } = await registerPlayer(app);
      for (const startedAt of [
        '2026-10-31T23:59:00.000Z', // avant la période
        '2026-11-03T07:00:00.000Z',
        '2026-11-16T07:00:00.000Z',
        '2026-12-01T00:00:00.000Z', // borne de fin exclue
      ]) {
        await app.inject({ method: 'POST', url: '/api/activities', headers, payload: run(startedAt) });
      }
      const other = await registerPlayer(app);
      await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers: other.headers,
        payload: run('2026-11-05T07:00:00.000Z'),
      });

      const response = await app.inject({
        method: 'GET',
        url: '/api/activities/me/summary?from=2026-11-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z',
        headers,
      });

      expect(response.statusCode).toBe(200);
      const { activities } = response.json();
      expect(activities.map((a: { startedAt: string }) => a.startedAt)).toEqual([
        '2026-11-16T07:00:00.000Z',
        '2026-11-03T07:00:00.000Z',
      ]);
      expect(activities[0]).not.toHaveProperty('coordinates');
      expect(activities[0]).not.toHaveProperty('recording');
      expect(activities[0]).toMatchObject({ distanceMeters: 5000, durationSeconds: 1800 });
    });

    it('accepte un décalage horaire (minuit heure de Paris)', async () => {
      const { headers } = await registerPlayer(app);
      const response = await app.inject({
        method: 'GET',
        url: `/api/activities/me/summary?from=${encodeURIComponent('2026-11-16T00:00:00+01:00')}&to=${encodeURIComponent('2026-11-23T00:00:00+01:00')}`,
        headers,
      });
      expect(response.statusCode).toBe(200);
    });

    it.each([
      ['', /from/],
      ['?from=hier&to=2026-12-01T00:00:00.000Z', /from invalide/],
      ['?from=2026-12-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z', /postérieur/],
      ['?from=2024-01-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z', /trop longue/],
    ])('refuse des bornes invalides (%s)', async (query, message) => {
      const { headers } = await registerPlayer(app);
      const response = await app.inject({
        method: 'GET',
        url: `/api/activities/me/summary${query}`,
        headers,
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toMatch(message);
    });

    it('exige une session', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/activities/me/summary?from=2026-11-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z',
      });
      expect(response.statusCode).toBe(401);
    });
  });

  describe('import de séances de montre', () => {
    const watchRun = {
      activityType: 'run',
      startedAt: '2026-11-16T07:00:00.000Z',
      endedAt: '2026-11-16T08:01:00.000Z',
      durationSeconds: 3660,
      distanceMeters: 10350,
      external: {
        source: 'health-connect',
        id: 'hc-garmin-run-1',
        deviceName: 'Garmin Forerunner 255',
      },
    };

    it('mélange sorties téléphone et montre dans un seul historique, la plus récente en premier', async () => {
      const { headers } = await registerPlayer(app);
      const phoneRun = (startedAt: string, endedAt: string) => ({
        activityType: 'run',
        startedAt,
        endedAt,
        durationSeconds: 1800,
        distanceMeters: 5000,
      });

      for (const payload of [
        phoneRun('2026-11-10T07:00:00.000Z', '2026-11-10T07:30:00.000Z'),
        watchRun, // 16/11
        phoneRun('2026-11-17T18:00:00.000Z', '2026-11-17T18:30:00.000Z'),
      ]) {
        const res = await app.inject({ method: 'POST', url: '/api/activities', headers, payload });
        expect(res.statusCode).toBe(201);
      }

      const { activities } = (
        await app.inject({ method: 'GET', url: '/api/activities/me', headers })
      ).json();

      expect(activities.map((a: { startedAt: string }) => a.startedAt)).toEqual([
        '2026-11-17T18:00:00.000Z',
        '2026-11-16T07:00:00.000Z',
        '2026-11-10T07:00:00.000Z',
      ]);
      expect(activities[0].external).toBeUndefined();
      expect(activities[1].external.deviceName).toBe('Garmin Forerunner 255');
    });

    it('enregistre la séance sans tracé puis refuse de la réimporter sans recréditer d’XP', async () => {
      const { headers } = await registerPlayer(app);

      const first = await app.inject({ method: 'POST', url: '/api/activities', headers, payload: watchRun });
      expect(first.statusCode).toBe(201);
      // 61 min actives × 2 XP.
      expect(first.json().xpEarned).toBe(122);

      const second = await app.inject({ method: 'POST', url: '/api/activities', headers, payload: watchRun });
      expect(second.statusCode).toBe(409);
      expect(second.json().activityId).toBe(first.json().activityId);

      const player = await app.inject({ method: 'GET', url: '/api/players/me', headers });
      expect(player.json().experience).toBe(122);

      const list = await app.inject({ method: 'GET', url: '/api/activities/me', headers });
      const activities = list.json().activities;
      expect(activities).toHaveLength(1);
      expect(activities[0].external).toEqual(watchRun.external);
      expect(activities[0].coordinates).toEqual([]);
    });

    it('laisse un autre joueur importer une séance de même identifiant', async () => {
      const { headers } = await registerPlayer(app);
      const response = await app.inject({ method: 'POST', url: '/api/activities', headers, payload: watchRun });
      expect(response.statusCode).toBe(201);
    });

    it('rejette une source inconnue ou un identifiant vide', async () => {
      const { headers } = await registerPlayer(app);
      for (const external of [
        { source: 'strava', id: 'x' },
        { source: 'health-connect', id: '  ' },
        { source: 'health-connect', id: 'ok', deviceName: 'x'.repeat(101) },
      ]) {
        const response = await app.inject({
          method: 'POST',
          url: '/api/activities',
          headers,
          payload: { ...watchRun, external },
        });
        expect(response.statusCode).toBe(400);
      }
    });
  });

  describe('carte des sorties du joueur (#120)', () => {
    const run = {
      activityType: 'run',
      startedAt: '2026-11-18T07:00:00.000Z',
      endedAt: '2026-11-18T07:30:00.000Z',
      durationSeconds: 1800,
      distanceMeters: 5000,
      coordinates: [
        [2.35, 48.85],
        [2.36, 48.86],
      ],
    };

    const setTrackPrivacy = (session: TestSession | null, payload: object) =>
      app.inject({ method: 'PUT', url: '/api/players/me/track-privacy', headers: session?.headers, payload });

    const readProfile = async (session: TestSession) => {
      const response = await app.inject({ method: 'GET', url: '/api/players/me', headers: session.headers });
      expect(response.statusCode).toBe(200);
      return response.json();
    };

    it('cachée par défaut, avec 200 m proposés, sans jamais renvoyer la graine', async () => {
      const owner = await registerPlayer(app);
      const profile = await readProfile(owner);

      expect(profile).toMatchObject({ trackVisibility: 'owner', trackMaskMeters: 200 });
      expect(JSON.stringify(profile).toLowerCase()).not.toContain('seed');
    });

    it('exige une session', async () => {
      expect((await setTrackPrivacy(null, { visibility: 'followers', maskMeters: 200 })).statusCode).toBe(401);
    });

    it('400 : champ manquant, valeur hors liste ou champ en trop, sans rien changer', async () => {
      const owner = await registerPlayer(app);
      for (const payload of [
        {},
        { visibility: 'followers' },
        { maskMeters: 200 },
        { visibility: 'public', maskMeters: 200 },
        { visibility: 'followers', maskMeters: '200' },
        { visibility: 'followers', maskMeters: null },
        { visibility: 'followers', maskMeters: 150 },
        { visibility: 'followers', maskMeters: 2000 },
        { visibility: 'followers', maskMeters: 200, seed: 'choisie' },
      ]) {
        const response = await setTrackPrivacy(owner, payload);
        expect(response.statusCode, JSON.stringify(payload)).toBe(400);
        expect(response.json().error).toEqual(expect.any(String));
      }
      expect(await readProfile(owner)).toMatchObject({ trackVisibility: 'owner', trackMaskMeters: 200 });
    });

    it('200 : enregistre chaque réglage proposé, relu par le profil', async () => {
      const owner = await registerPlayer(app);
      for (const maskMeters of [0, 100, 500, 1000, 200]) {
        const response = await setTrackPrivacy(owner, { visibility: 'followers', maskMeters });
        expect(response.statusCode).toBe(200);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.json()).toMatchObject({ trackVisibility: 'followers', trackMaskMeters: maskMeters });
        expect(await readProfile(owner)).toMatchObject({ trackVisibility: 'followers', trackMaskMeters: maskMeters });
      }
      expect((await setTrackPrivacy(owner, { visibility: 'owner', maskMeters: 500 })).statusCode).toBe(200);
      expect(await readProfile(owner)).toMatchObject({ trackVisibility: 'owner', trackMaskMeters: 500 });
    });

    it('le détail du propriétaire montre ce que voient ses abonnés', async () => {
      const owner = await registerPlayer(app);
      const created = await app.inject({ method: 'POST', url: '/api/activities', headers: owner.headers, payload: run });
      expect(created.statusCode).toBe(201);
      const id = created.json().activityId;
      const followerTrace = async () => {
        const response = await app.inject({ method: 'GET', url: `/api/activities/${id}`, headers: owner.headers });
        expect(response.statusCode).toBe(200);
        return response.json().followerTrace;
      };

      // Carte cachée : null. Montrée sans masque : tout le tracé. Montrée avec 1 km : rien.
      expect(await followerTrace()).toBeNull();
      await setTrackPrivacy(owner, { visibility: 'followers', maskMeters: 0 });
      expect(await followerTrace()).toEqual([run.coordinates]);
      await setTrackPrivacy(owner, { visibility: 'followers', maskMeters: 1000 });
      expect(await followerTrace()).toEqual([]);
    });
  });
});

describe('connexion Google (Auth0)', () => {
  const identity = {
    sub: 'google-oauth2|123',
    email: 'Hugo@Gmail.com',
    emailVerified: true,
    name: 'Hugo Bike',
  };

  async function googleApp(verify: IGoogleIdentityVerifier['verify']) {
    const playerRepo = new InMemoryPlayerRepository();
    const app = await buildTestApp({ playerRepo, googleVerifier: { verify } });
    return { app, playerRepo };
  }

  const loginWithGoogle = (app: FastifyInstance) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/google',
      payload: { idToken: 'header.payload.signature-du-jeton' },
    });

  it('répond 503 quand Google n’est pas configuré', async () => {
    const app = await buildTestApp();
    expect((await loginWithGoogle(app)).statusCode).toBe(503);
    await app.close();
  });

  it('crée un compte sans mot de passe au premier passage, puis le retrouve', async () => {
    const { app, playerRepo } = await googleApp(vi.fn().mockResolvedValue(identity));

    const first = await loginWithGoogle(app);
    expect(first.statusCode).toBe(200);
    expect(first.json().player).toMatchObject({
      email: 'hugo@gmail.com',
      username: 'Hugo_Bike',
      hasPassword: false,
      googleLinked: true,
    });

    const second = await loginWithGoogle(app);
    expect(second.json().player.id).toBe(first.json().player.id);
    expect((await playerRepo.findByAuth0Sub(identity.sub))?.passwordHash).toBeNull();
    await app.close();
  });

  it('associe Google au compte existant seulement après confirmation du mot de passe', async () => {
    const { app } = await googleApp(vi.fn().mockResolvedValue(identity));
    const existing = await registerPlayer(app, { email: 'hugo@gmail.com' });

    const collision = await loginWithGoogle(app);
    expect(collision.statusCode).toBe(409);
    expect(collision.json().code).toBe('GOOGLE_LINK_REQUIRED');
    const link = (password: string) => app.inject({
      method: 'POST',
      url: '/api/auth/google/link',
      headers: existing.headers,
      payload: { idToken: 'header.payload.signature-du-jeton', password },
    });
    expect((await link('mauvais')).statusCode).toBe(403);
    expect((await link('Motdepasse-solide1!')).statusCode).toBe(200);
    const response = await loginWithGoogle(app);

    expect(response.json().player).toMatchObject({
      id: existing.playerId,
      hasPassword: true,
      googleLinked: true,
    });
    await app.close();
  });

  it('Google natif : une seule requête consomme le défi et retrouve le joueur Auth0', async () => {
    const playerRepo = new InMemoryPlayerRepository();
    const app = await buildTestApp({
      playerRepo,
      authChallengeRepo: new InMemoryAuthChallengeRepository(),
      nativeGoogleVerifier: { verify: async (idToken, nonce) => {
        if (idToken !== nonce) throw new Error('nonce incorrect');
        return identity;
      } },
      googleVerifier: { verify: async () => identity },
    });
    try {
      const { player } = (await loginWithGoogle(app)).json();
      const attempt = await app.inject({ method: 'POST', url: '/api/auth/google/native/options' });
      expect(attempt.statusCode).toBe(200);
      const { attemptId, nonce } = attempt.json();
      const login = (idToken: string) => app.inject({
        method: 'POST', url: '/api/auth/google/native', payload: { attemptId, idToken },
      });
      expect((await login('un-autre-nonce-invalide')).statusCode).toBe(401);
      const results = await Promise.all([login(nonce), login(nonce)]);
      expect(results.map((result) => result.statusCode).sort()).toEqual([200, 401]);
      expect(results.find((result) => result.statusCode === 200)?.json().player.id).toBe(player.id);
    } finally {
      await app.close();
    }
  });

  it('refuse un e-mail Google non vérifié et un jeton invalide', async () => {
    const unverified = await googleApp(
      vi.fn().mockResolvedValue({ ...identity, emailVerified: false }),
    );
    expect((await loginWithGoogle(unverified.app)).statusCode).toBe(403);
    await unverified.app.close();

    const invalid = await googleApp(vi.fn().mockRejectedValue(new Error('bad signature')));
    expect((await loginWithGoogle(invalid.app)).statusCode).toBe(401);
    await invalid.app.close();
  });

  it('le jeton de session d’un compte Google donne accès au profil', async () => {
    const { app } = await googleApp(vi.fn().mockResolvedValue(identity));
    const { token } = (await loginWithGoogle(app)).json();
    const me = await app.inject({
      method: 'GET',
      url: '/api/players/me',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(me.json().email).toBe('hugo@gmail.com');
    await app.close();
  });
});

describe('amis', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp();
  }, 15000);

  afterAll(async () => {
    await app.close();
  });

  it('exige une session', async () => {
    for (const [method, url] of [
      ['GET', '/api/players'],
      ['GET', '/api/friends'],
      ['GET', '/api/friends/suggestions'],
      ['GET', '/api/friends/leaderboard'],
      ['GET', '/api/friends/activities'],
      ['GET', `/api/friends/${randomUUID()}/activities/${randomUUID()}`],
      ['PUT', '/api/players/me/track-privacy'],
      ['PUT', '/api/friends/x'],
      ['DELETE', '/api/friends/x'],
    ] as const) {
      const response = await app.inject({ method, url });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('cherche les inscrits, suit un joueur puis ne le suit plus', async () => {
    const moi = await registerPlayer(app, { username: 'amis_moi' });
    const lea = await registerPlayer(app, { username: 'amis_Lea' });

    const search = await app.inject({
      method: 'GET',
      url: '/api/players?q=AMIS_',
      headers: moi.headers,
    });
    expect(search.statusCode).toBe(200);
    expect(search.json().players).toEqual([
      expect.objectContaining({ id: lea.playerId, username: 'amis_Lea', following: false }),
    ]);
    expect(search.json().players[0]).not.toHaveProperty('email');

    const follow = await app.inject({
      method: 'PUT',
      url: `/api/friends/${lea.playerId}`,
      headers: moi.headers,
    });
    expect(follow.statusCode).toBe(204);

    const friends = await app.inject({ method: 'GET', url: '/api/friends', headers: moi.headers });
    expect(friends.json().friends.map((p: { id: string }) => p.id)).toEqual([lea.playerId]);

    const again = await app.inject({
      method: 'GET',
      url: '/api/players?q=amis_lea',
      headers: moi.headers,
    });
    expect(again.json().players[0].following).toBe(true);

    const unfollow = await app.inject({
      method: 'DELETE',
      url: `/api/friends/${lea.playerId}`,
      headers: moi.headers,
    });
    expect(unfollow.statusCode).toBe(204);
    const after = await app.inject({ method: 'GET', url: '/api/friends', headers: moi.headers });
    expect(after.json().friends).toEqual([]);
  });

  it('refuse de se suivre soi-même ou un joueur inconnu', async () => {
    const moi = await registerPlayer(app);
    const self = await app.inject({
      method: 'PUT',
      url: `/api/friends/${moi.playerId}`,
      headers: moi.headers,
    });
    expect(self.statusCode).toBe(400);
    const unknown = await app.inject({
      method: 'PUT',
      url: '/api/friends/00000000-0000-4000-8000-000000000000',
      headers: moi.headers,
    });
    expect(unknown.statusCode).toBe(404);
  });

  it('borne le nombre de résultats demandé', async () => {
    const moi = await registerPlayer(app);
    for (const limit of ['0', '51', 'abc']) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/players?limit=${limit}`,
        headers: moi.headers,
      });
      expect(response.statusCode, `limit=${limit}`).toBe(400);
    }
    const ok = await app.inject({
      method: 'GET',
      url: '/api/players?limit=1',
      headers: moi.headers,
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().players.length).toBeLessThanOrEqual(1);
  });

  it('refuse une recherche trop longue', async () => {
    const moi = await registerPlayer(app);
    const response = await app.inject({
      method: 'GET',
      url: `/api/players?q=${'a'.repeat(41)}`,
      headers: moi.headers,
    });
    expect(response.statusCode).toBe(400);
  });

  it('classement entre amis : moi et les joueurs suivis, période obligatoire', async () => {
    const moi = await registerPlayer(app, { username: 'classement_moi' });
    const ami = await registerPlayer(app, { username: 'classement_ami' });
    await app.inject({ method: 'PUT', url: `/api/friends/${ami.playerId}`, headers: moi.headers });

    const missing = await app.inject({
      method: 'GET',
      url: '/api/friends/leaderboard',
      headers: moi.headers,
    });
    expect(missing.statusCode).toBe(400);

    const response = await app.inject({
      method: 'GET',
      url: '/api/friends/leaderboard?from=2026-11-16T00:00:00.000Z&to=2026-11-23T00:00:00.000Z',
      headers: moi.headers,
    });
    expect(response.statusCode).toBe(200);
    const board = response.json().leaderboard;
    expect(board.map((e: { username: string }) => e.username).sort()).toEqual([
      'classement_ami',
      'classement_moi',
    ]);
    expect(board.find((e: { isMe: boolean }) => e.isMe)).toMatchObject({
      id: moi.playerId,
      distanceMeters: 0,
      rank: 1,
    });
    expect(board[0]).not.toHaveProperty('email');
    expect(board.find((e: { isMe: boolean }) => e.isMe)).toMatchObject({
      progressPoints: 0,
      contribution: 0,
    });
  });

  it('classement entre amis : critère et sport validés', async () => {
    const moi = await registerPlayer(app);
    const week = 'from=2026-11-16T00:00:00.000Z&to=2026-11-23T00:00:00.000Z';
    const get = (query: string) =>
      app.inject({ method: 'GET', url: `/api/friends/leaderboard?${week}&${query}`, headers: moi.headers });

    expect((await get('sport=bike')).statusCode).toBe(200);
    expect((await get('metric=contribution')).statusCode).toBe(200);
    expect((await get('metric=points')).statusCode).toBe(200);
    const badSport = await get('sport=parapente');
    expect(badSport.statusCode).toBe(400);
    expect(badSport.json()).toEqual({ error: 'Sport inconnu' });
    const badMetric = await get('metric=vitesse');
    expect(badMetric.statusCode).toBe(400);
    expect(badMetric.json()).toEqual({ error: 'Critère de classement inconnu' });
  });

  it("fil d'activités : jamais de tracé brut, et une vignette seulement si la carte est montrée", async () => {
    const moi = await registerPlayer(app);
    const ami = await registerPlayer(app);
    await app.inject({ method: 'PUT', url: `/api/friends/${ami.playerId}`, headers: moi.headers });
    // Environ 2,6 km vers le nord-est, un point tous les 13 m.
    const coordinates = Array.from({ length: 200 }, (_, index) => [2.3 + index * 0.0001, 49.9 + index * 0.0001]);
    const created = await app.inject({
      method: 'POST',
      url: '/api/activities',
      headers: ami.headers,
      payload: {
        activityType: 'run',
        startedAt: '2026-11-18T07:00:00.000Z',
        endedAt: '2026-11-18T07:30:00.000Z',
        durationSeconds: 1800,
        distanceMeters: 2600,
        coordinates,
      },
    });
    expect(created.statusCode).toBe(201);

    const response = await app.inject({ method: 'GET', url: '/api/friends/activities', headers: moi.headers });

    expect(response.statusCode).toBe(200);
    const [activity] = response.json().activities;
    expect(activity.id).toBe(created.json().activityId);
    expect(activity.trace).toBeNull();
    expect(activity).not.toHaveProperty('coordinates');

    // Carte montrée avec 200 m : le tracé arrive allégé, coupé à R/2 au moins (100 m, #210)
    // du départ et de l'arrivée.
    const shared = await app.inject({
      method: 'PUT',
      url: '/api/players/me/track-privacy',
      headers: ami.headers,
      payload: { visibility: 'followers', maskMeters: 200 },
    });
    expect(shared.statusCode).toBe(200);
    const [withTrace] = (
      await app.inject({ method: 'GET', url: '/api/friends/activities', headers: moi.headers })
    ).json().activities;
    expect(withTrace).not.toHaveProperty('coordinates');
    const visible: [number, number][] = withTrace.trace.flat();
    expect(visible.length).toBeGreaterThanOrEqual(2);
    const [first, last] = [coordinates[0], coordinates[coordinates.length - 1]];
    for (const [longitude, latitude] of visible) {
      for (const [lng, lat] of [first, last]) {
        expect(distanceMeters({ longitude, latitude }, { longitude: lng, latitude: lat })).toBeGreaterThanOrEqual(99.5);
      }
    }
  });

  it("fil d'activités : sorties de mes amis, sans tracé, limite bornée", async () => {
    const moi = await registerPlayer(app);
    const ami = await registerPlayer(app);
    await app.inject({ method: 'PUT', url: `/api/friends/${ami.playerId}`, headers: moi.headers });
    const created = await app.inject({
      method: 'POST',
      url: '/api/activities',
      headers: ami.headers,
      payload: {
        activityType: 'run',
        startedAt: '2026-11-17T07:00:00.000Z',
        endedAt: '2026-11-17T08:00:00.000Z',
        durationSeconds: 3600,
        distanceMeters: 10_000,
      },
    });
    expect(created.statusCode).toBe(201);

    const response = await app.inject({
      method: 'GET',
      url: '/api/friends/activities',
      headers: moi.headers,
    });
    expect(response.statusCode).toBe(200);
    const [activity] = response.json().activities;
    expect(activity).toMatchObject({
      activityType: 'run',
      distanceMeters: 10_000,
      startedAt: '2026-11-17T07:00:00.000Z',
      player: { id: ami.playerId },
    });
    expect(activity).not.toHaveProperty('coordinates');
    expect(activity.player).not.toHaveProperty('email');

    const tooMany = await app.inject({
      method: 'GET',
      url: '/api/friends/activities?limit=51',
      headers: moi.headers,
    });
    expect(tooMany.statusCode).toBe(400);
  });

  describe('compte privé', () => {
    /** `prive` passe en compte privé : `abonne` le suit sans retour, `ami` est son ami réciproque. */
    const privateAccountWithFollowers = async () => {
      const [prive, abonne, ami] = await Promise.all([
        registerPlayer(app),
        registerPlayer(app),
        registerPlayer(app),
      ]);
      const visibility = await app.inject({
        method: 'PUT',
        url: '/api/players/me/visibility',
        headers: prive.headers,
        payload: { accountVisibility: 'private' },
      });
      expect(visibility.statusCode).toBe(200);

      const follow = async (from: typeof prive, to: typeof prive) => {
        const response = await app.inject({
          method: 'PUT',
          url: `/api/friends/${to.playerId}`,
          headers: from.headers,
        });
        expect(response.statusCode).toBe(204);
      };
      await follow(abonne, prive);
      await follow(ami, prive);
      await follow(prive, ami);

      const created = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers: prive.headers,
        payload: {
          activityType: 'run',
          startedAt: '2026-11-17T07:00:00.000Z',
          endedAt: '2026-11-17T08:00:00.000Z',
          durationSeconds: 3600,
          distanceMeters: 10_000,
        },
      });
      expect(created.statusCode).toBe(201);
      return { prive, abonne, ami, activityId: created.json().activityId as string };
    };

    it("fil d'activités : ses sorties ne vont qu'à ses amis réciproques", async () => {
      const { abonne, ami, activityId } = await privateAccountWithFollowers();
      const feedIds = async (viewer: typeof abonne) => {
        const response = await app.inject({
          method: 'GET',
          url: '/api/friends/activities',
          headers: viewer.headers,
        });
        expect(response.statusCode).toBe(200);
        return response.json().activities.map((activity: { id: string }) => activity.id);
      };

      expect(await feedIds(abonne)).toEqual([]);
      expect(await feedIds(ami)).toEqual([activityId]);
    });

    it("classement : il n'y figure que pour ses amis réciproques", async () => {
      const { prive, abonne, ami } = await privateAccountWithFollowers();
      const boardIds = async (viewer: typeof abonne) => {
        const response = await app.inject({
          method: 'GET',
          url: '/api/friends/leaderboard?from=2026-11-16T00:00:00.000Z&to=2026-11-23T00:00:00.000Z',
          headers: viewer.headers,
        });
        expect(response.statusCode).toBe(200);
        return response.json().leaderboard.map((entry: { id: string }) => entry.id);
      };

      expect(await boardIds(abonne)).toEqual([abonne.playerId]);
      expect(await boardIds(ami)).toContain(prive.playerId);
    });
  });

  it('sans sortie GPS : aucune suggestion', async () => {
    const moi = await registerPlayer(app);
    const response = await app.inject({
      method: 'GET',
      url: '/api/friends/suggestions',
      headers: moi.headers,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ suggestions: [], hasGpsActivity: false });
  });

  it('suggère un joueur qui me suit et un ami de mon ami, à plat avec leur raison', async () => {
    const [moi, fan, ami, cible] = await Promise.all([
      registerPlayer(app, { username: 'Moi_Sugg' }),
      registerPlayer(app, { username: 'Fan_Sugg' }),
      registerPlayer(app, { username: 'Ami_Sugg' }),
      registerPlayer(app, { username: 'Cible_Sugg' }),
    ]);
    const follow = (who: typeof moi, target: typeof moi) =>
      app.inject({ method: 'PUT', url: `/api/friends/${target.playerId}`, headers: who.headers });
    await follow(fan, moi);
    await follow(moi, ami);
    await follow(ami, moi);
    await follow(ami, cible);

    const response = await app.inject({
      method: 'GET',
      url: '/api/friends/suggestions',
      headers: moi.headers,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      hasGpsActivity: false,
      suggestions: [
        expect.objectContaining({ id: fan.playerId, username: 'Fan_Sugg', reason: 'follows-you' }),
        expect.objectContaining({
          id: cible.playerId,
          username: 'Cible_Sugg',
          reason: 'mutual-friends',
          mutualCount: 1,
          viaUsername: 'Ami_Sugg',
        }),
      ],
    });
    expect(response.json().suggestions[0]).not.toHaveProperty('player');
    expect(response.json().suggestions[0]).not.toHaveProperty('email');
  });
});

describe('déploiement derrière Nginx', () => {
  it('autorise la modification des préférences push depuis le WebView Android', async () => {
    const app = await buildTestApp({ corsOrigins: ['https://localhost'] });
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/api/push/preferences',
      headers: {
        origin: 'https://localhost',
        'access-control-request-method': 'PATCH',
        'access-control-request-headers': 'authorization,content-type',
      },
    });
    await app.close();

    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('https://localhost');
    expect(String(response.headers['access-control-allow-methods']).split(',').map(method => method.trim()))
      .toContain('PATCH');
  });

  it("n'autorise que les origines CORS configurées", async () => {
    const app = await buildTestApp({ corsOrigins: ['capacitor://localhost', 'https://localhost'] });
    const allowed = await app.inject({ method: 'GET', url: '/health', headers: { origin: 'https://localhost' } });
    const refused = await app.inject({ method: 'GET', url: '/health', headers: { origin: 'https://evil.example' } });
    await app.close();

    expect(allowed.headers['access-control-allow-origin']).toBe('https://localhost');
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
  });

  it("lit l'IP client dans X-Forwarded-For seulement si trustProxy est actif", async () => {
    for (const trustProxy of [true, false]) {
      const app = await buildTestApp({ trustProxy });
      app.get('/ip', async (req) => ({ ip: req.ip }));
      const response = await app.inject({
        method: 'GET',
        url: '/ip',
        remoteAddress: '172.18.0.2',
        headers: { 'x-forwarded-for': '10.1.200.7' },
      });
      await app.close();
      expect(response.json().ip).toBe(trustProxy ? '10.1.200.7' : '172.18.0.2');
    }
  });
});

describe('notifications', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp();
  }, 15000);

  afterAll(async () => {
    await app.close();
  });

  it('exige une session', async () => {
    for (const [method, url] of [
      ['GET', '/api/notifications'],
      ['PUT', '/api/notifications/read-state'],
    ] as const) {
      const response = await app.inject({ method, url });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('suivre un joueur le prévient, avec le compteur de non lues', async () => {
    const mathieu = await registerPlayer(app, { username: 'notif_mathieu' });
    const test = await registerPlayer(app, { username: 'notif_test' });

    await app.inject({ method: 'PUT', url: `/api/friends/${test.playerId}`, headers: mathieu.headers });

    const inbox = await app.inject({ method: 'GET', url: '/api/notifications', headers: test.headers });
    expect(inbox.statusCode).toBe(200);
    const body = inbox.json();
    expect(body.unreadCount).toBe(1);
    expect(body.notifications).toEqual([
      expect.objectContaining({
        type: 'follow',
        read: false,
        followingBack: false,
        actor: { id: mathieu.playerId, username: 'notif_mathieu', level: 1, avatarUrl: null },
      }),
    ]);

    const mine = await app.inject({ method: 'GET', url: '/api/notifications', headers: mathieu.headers });
    expect(mine.json()).toEqual({ unreadCount: 0, notifications: [] });
  });

  it('marque lues ou non lues uniquement ses propres notifications', async () => {
    const a = await registerPlayer(app);
    const b = await registerPlayer(app);
    await app.inject({ method: 'PUT', url: `/api/friends/${b.playerId}`, headers: a.headers });
    await app.inject({ method: 'PUT', url: `/api/friends/${a.playerId}`, headers: b.headers });
    const [forB] = (
      await app.inject({ method: 'GET', url: '/api/notifications', headers: b.headers })
    ).json().notifications;

    // a tente de marquer la notification de b : sans effet chez b.
    const foreign = await app.inject({
      method: 'PUT',
      url: '/api/notifications/read-state',
      headers: a.headers,
      payload: { ids: [forB.id], read: true },
    });
    expect(foreign.statusCode).toBe(200);
    const stillUnread = await app.inject({ method: 'GET', url: '/api/notifications', headers: b.headers });
    expect(stillUnread.json().unreadCount).toBe(1);

    const readOne = await app.inject({
      method: 'PUT',
      url: '/api/notifications/read-state',
      headers: b.headers,
      payload: { ids: [forB.id], read: true },
    });
    expect(readOne.json()).toEqual({ unreadCount: 0 });

    const undo = await app.inject({
      method: 'PUT',
      url: '/api/notifications/read-state',
      headers: b.headers,
      payload: { ids: [forB.id], read: false },
    });
    expect(undo.json()).toEqual({ unreadCount: 1 });

    const all = await app.inject({
      method: 'PUT',
      url: '/api/notifications/read-state',
      headers: b.headers,
      payload: { read: true },
    });
    expect(all.json()).toEqual({ unreadCount: 0 });
  });

  it('valide les paramètres', async () => {
    const moi = await registerPlayer(app);
    for (const payload of [{}, { read: 'oui' }, { ids: ['pas-un-uuid'], read: true }]) {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/notifications/read-state',
        headers: moi.headers,
        payload,
      });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
    const tooMany = await app.inject({
      method: 'GET',
      url: '/api/notifications?limit=51',
      headers: moi.headers,
    });
    expect(tooMany.statusCode).toBe(400);
  });
});

describe('photo de profil', () => {
  const PNG_1PX =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp();
  }, 15000);

  afterAll(async () => {
    await app.close();
  });

  const upload = (headers: Record<string, string>, image: string) =>
    app.inject({ method: 'PUT', url: '/api/players/me/avatar', headers, payload: { image } });

  it('exige une session pour changer ou retirer sa photo', async () => {
    expect((await app.inject({ method: 'PUT', url: '/api/players/me/avatar' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'DELETE', url: '/api/players/me/avatar' })).statusCode).toBe(
      401,
    );
  });

  it('enregistre la photo, la sert telle quelle et la montre aux autres joueurs', async () => {
    const moi = await registerPlayer(app, { username: 'photo_moi' });
    const autre = await registerPlayer(app, { username: 'photo_autre' });

    const saved = await upload(moi.headers, `data:image/png;base64,${PNG_1PX}`);
    expect(saved.statusCode).toBe(200);
    const { avatarUrl } = saved.json();
    expect(avatarUrl).toMatch(new RegExp(`^/api/players/${moi.playerId}/avatar\\?v=\\d+$`));

    const me = await app.inject({ method: 'GET', url: '/api/players/me', headers: moi.headers });
    expect(me.json().avatarUrl).toBe(avatarUrl);

    const image = await app.inject({ method: 'GET', url: avatarUrl });
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.headers['cache-control']).toBe('private, max-age=300');
    expect(image.headers['x-content-type-options']).toBe('nosniff');
    expect(image.rawPayload.equals(Buffer.from(PNG_1PX, 'base64'))).toBe(true);

    const seen = await app.inject({
      method: 'GET',
      url: '/api/players?q=photo_moi',
      headers: autre.headers,
    });
    expect(seen.json().players[0].avatarUrl).toBe(avatarUrl);

    await app.inject({ method: 'PUT', url: `/api/friends/${autre.playerId}`, headers: moi.headers });
    const notif = await app.inject({ method: 'GET', url: '/api/notifications', headers: autre.headers });
    expect(notif.json().notifications[0].actor.avatarUrl).toBe(avatarUrl);
  });

  it('une nouvelle photo change l\'adresse ; la retirer revient à l\'initiale', async () => {
    const moi = await registerPlayer(app);
    const first = (await upload(moi.headers, `data:image/png;base64,${PNG_1PX}`)).json().avatarUrl;
    const second = (await upload(moi.headers, `data:image/png;base64,${PNG_1PX}`)).json().avatarUrl;
    expect(second).not.toBe(first);

    const removed = await app.inject({
      method: 'DELETE',
      url: '/api/players/me/avatar',
      headers: moi.headers,
    });
    expect(removed.json()).toEqual({ avatarUrl: null });
    expect((await app.inject({ method: 'GET', url: second })).statusCode).toBe(404);
    const me = await app.inject({ method: 'GET', url: '/api/players/me', headers: moi.headers });
    expect(me.json().avatarUrl).toBeNull();
  });

  it('refuse le SVG, un faux fichier image et une requête mal formée', async () => {
    const moi = await registerPlayer(app);
    const svg = Buffer.from('<svg onload="alert(1)"/>').toString('base64');
    for (const image of [
      `data:image/svg+xml;base64,${svg}`,
      `data:image/png;base64,${Buffer.from('<html>').toString('base64')}`,
    ]) {
      const response = await upload(moi.headers, image);
      expect(response.statusCode, image.slice(0, 30)).toBe(400);
    }
    const missing = await app.inject({
      method: 'PUT',
      url: '/api/players/me/avatar',
      headers: moi.headers,
      payload: {},
    });
    expect(missing.statusCode).toBe(400);
    const me = await app.inject({ method: 'GET', url: '/api/players/me', headers: moi.headers });
    expect(me.json().avatarUrl).toBeNull();
  });

  it('404 pour un joueur sans photo ou inconnu', async () => {
    const moi = await registerPlayer(app);
    expect((await app.inject({ method: 'GET', url: `/api/players/${moi.playerId}/avatar` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/players/inconnu/avatar' })).statusCode).toBe(404);
  });
});

describe('comptes sanctionnés par la modération', () => {
  const PNG_1PX =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
  let app: FastifyInstance;
  let playerRepo: InMemoryPlayerRepository;
  let notificationRepo: InMemoryNotificationRepository;

  beforeAll(async () => {
    playerRepo = new InMemoryPlayerRepository();
    // Les dépôts en mémoire que l'application créerait seule, gardés pour y déposer un
    // événement de jeu (sans auteur), comme le font les raids, les quêtes et les trophées.
    const activityRepo = new InMemoryActivityRepository();
    const socialRepo = new InMemorySocialRepository(playerRepo, activityRepo);
    notificationRepo = new InMemoryNotificationRepository(playerRepo, socialRepo);
    app = await buildTestApp({ playerRepo, activityRepo, socialRepo, notificationRepo });
  }, 15000);

  afterAll(async () => {
    await app.close();
  });

  /** Un joueur inscrit par état de modération, nommé `prefixe_cas`. */
  const accounts = (prefix: string) =>
    accountsBySanction((key) => registerPlayer(app, { username: `${prefix}_${key}` }));

  /** Pose les sanctions après coup : les suivis, sorties et photos créés avant restent en place. */
  const sanction = (accounts: Record<SanctionKey, TestSession>) => {
    for (const key of SANCTION_KEYS) {
      const { status, suspendedUntil } = sanctionFor(key);
      playerRepo.setModerationStatus(accounts[key].playerId, status, suspendedUntil);
    }
  };

  const get = (url: string, viewer?: TestSession) =>
    app.inject({ method: 'GET', url, headers: viewer?.headers });
  const follow = (from: TestSession, to: TestSession) =>
    app.inject({ method: 'PUT', url: `/api/friends/${to.playerId}`, headers: from.headers });

  it('profil public et photo : 404 comme un inconnu pour un compte banni ou suspendu', async () => {
    const comptes = await accounts('public');
    for (const key of SANCTION_KEYS) {
      const saved = await app.inject({
        method: 'PUT',
        url: '/api/players/me/avatar',
        headers: comptes[key].headers,
        payload: { image: `data:image/png;base64,${PNG_1PX}` },
      });
      expect(saved.statusCode).toBe(200);
    }
    sanction(comptes);
    const unknownProfile = await get(`/api/players/${UNKNOWN_ID}`);
    const unknownAvatar = await get(`/api/players/${UNKNOWN_ID}/avatar`);
    expect(unknownAvatar.headers['cache-control']).toBe('no-store');

    for (const key of HIDDEN_SANCTIONS) {
      const profile = await get(`/api/players/${comptes[key].playerId}`);
      expect([profile.statusCode, profile.json()], key).toEqual([404, unknownProfile.json()]);
      const avatar = await get(`/api/players/${comptes[key].playerId}/avatar`);
      expect([avatar.statusCode, avatar.json()], key).toEqual([404, unknownAvatar.json()]);
      expect(avatar.headers['cache-control'], key).toBe('no-store');
    }
    expect((await get(`/api/players/${comptes.echue.playerId}`)).json()).toMatchObject({
      username: 'public_echue',
    });
    expect((await get(`/api/players/${comptes.echue.playerId}/avatar`)).statusCode).toBe(200);
  });

  it('recherche et amis : un compte banni ou suspendu disparaît, avant la limite', async () => {
    const moi = await registerPlayer(app, { username: 'regard_moi' });
    const comptes = await accounts('regard');
    for (const key of SANCTION_KEYS) expect((await follow(moi, comptes[key])).statusCode).toBe(204);
    sanction(comptes);

    const search = await get('/api/players?q=regard_&limit=1', moi);
    expect(search.json().players.map((p: { username: string }) => p.username)).toEqual([
      'regard_echue',
    ]);
    // Sans limite : « sans_fin », trié après « echue », est lui aussi écarté.
    const all = await get('/api/players?q=regard_', moi);
    expect(all.json().players.map((p: { username: string }) => p.username)).toEqual(['regard_echue']);
    const friends = await get('/api/friends', moi);
    expect(friends.json().friends.map((p: { id: string }) => p.id)).toEqual([
      comptes.echue.playerId,
    ]);
  });

  it('suivre un compte banni ou suspendu : 404 comme un inconnu', async () => {
    const moi = await registerPlayer(app);
    const comptes = await accounts('suivi');
    sanction(comptes);
    const unknown = await app.inject({
      method: 'PUT',
      url: `/api/friends/${UNKNOWN_ID}`,
      headers: moi.headers,
    });

    for (const key of HIDDEN_SANCTIONS) {
      const response = await follow(moi, comptes[key]);
      expect([response.statusCode, response.json()], key).toEqual([404, unknown.json()]);
    }
    expect((await follow(moi, comptes.echue)).statusCode).toBe(204);
  });

  it('fil et classement : les sorties d’un compte sanctionné disparaissent, avant la limite', async () => {
    const moi = await registerPlayer(app, { username: 'course_moi' });
    const comptes = await accounts('course');
    for (const key of SANCTION_KEYS) {
      expect((await follow(moi, comptes[key])).statusCode).toBe(204);
      // Les comptes sanctionnés courent plus tard et plus loin.
      const hidden = key !== 'echue';
      const created = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers: comptes[key].headers,
        payload: {
          activityType: 'run',
          startedAt: hidden ? '2026-11-18T07:00:00.000Z' : '2026-11-17T07:00:00.000Z',
          endedAt: hidden ? '2026-11-18T08:00:00.000Z' : '2026-11-17T08:00:00.000Z',
          durationSeconds: 3600,
          distanceMeters: hidden ? 10_000 : 5_000,
        },
      });
      expect(created.statusCode).toBe(201);
    }
    sanction(comptes);

    const feed = await get('/api/friends/activities?limit=1', moi);
    expect(feed.json().activities.map((a: { player: { id: string } }) => a.player.id)).toEqual([
      comptes.echue.playerId,
    ]);
    const board = await get(
      '/api/friends/leaderboard?from=2026-11-16T00:00:00.000Z&to=2026-11-23T00:00:00.000Z',
      moi,
    );
    expect(board.json().leaderboard.map((e: { id: string; rank: number }) => [e.id, e.rank])).toEqual([
      [comptes.echue.playerId, 1],
      [moi.playerId, 2],
    ]);
  });

  it('suggestions : ni abonné, ni voisin, ni cible, ni intermédiaire « Suivi par » sanctionné', async () => {
    const moi = await registerPlayer(app, { username: 'sugg_moi' });
    const ami = await registerPlayer(app, { username: 'sugg_ami' });
    const cible = await registerPlayer(app, { username: 'sugg_cible' });
    const fans = await accounts('fan');
    const voisins = await accounts('voisin');
    const cibles = await accounts('cible');
    const liens = await accounts('lien');

    /** Même départ pour tous : chaque voisin court dans ma zone principale. */
    const runHere = async (runner: TestSession) => {
      const created = await app.inject({
        method: 'POST',
        url: '/api/activities',
        headers: runner.headers,
        payload: {
          activityType: 'run',
          startedAt: '2026-11-30T10:00:00.000Z',
          endedAt: '2026-11-30T10:15:00.000Z',
          durationSeconds: 900,
          distanceMeters: 1000,
          coordinates: [[2.3, 49.89], [2.31, 49.89]],
        },
      });
      expect(created.statusCode).toBe(201);
    };

    await follow(moi, ami);
    await follow(ami, moi);
    await runHere(moi);
    for (const key of SANCTION_KEYS) {
      await follow(fans[key], moi);
      await runHere(voisins[key]);
      await follow(ami, cibles[key]);
      await follow(moi, liens[key]);
      await follow(liens[key], moi);
      await follow(liens[key], cible);
    }
    for (const group of [fans, voisins, cibles, liens]) sanction(group);

    const response = await get('/api/friends/suggestions', moi);
    expect(response.json().suggestions).toEqual([
      expect.objectContaining({ id: fans.echue.playerId, reason: 'follows-you' }),
      expect.objectContaining({ id: voisins.echue.playerId, reason: 'main-zone' }),
      expect.objectContaining({
        id: cibles.echue.playerId,
        reason: 'mutual-friends',
        mutualCount: 1,
        viaUsername: 'sugg_ami',
      }),
      // Suivie par les quatre liens : seul le lien à la suspension échue compte et la présente.
      expect.objectContaining({
        id: cible.playerId,
        reason: 'mutual-friends',
        mutualCount: 1,
        viaUsername: 'lien_echue',
      }),
    ]);
  });

  it('notifications : liste et pastille ignorent un auteur sanctionné', async () => {
    const moi = await registerPlayer(app, { username: 'notif_moi' });
    const auteurs = await accounts('notif');
    for (const key of SANCTION_KEYS) expect((await follow(auteurs[key], moi)).statusCode).toBe(204);
    sanction(auteurs);

    const inbox = await get('/api/notifications?limit=1', moi);
    expect(inbox.json()).toMatchObject({
      unreadCount: 1,
      notifications: [{ actor: { id: auteurs.echue.playerId } }],
    });
    const read = await app.inject({
      method: 'PUT',
      url: '/api/notifications/read-state',
      headers: moi.headers,
      payload: { ids: [inbox.json().notifications[0].id], read: true },
    });
    expect(read.json()).toEqual({ unreadCount: 0 });
  });

  it('notifications : « Tout marquer comme lu » ne lit pas celles d’un auteur sanctionné', async () => {
    const moi = await registerPlayer(app, { username: 'toutlu_moi' });
    const auteurs = await accounts('toutlu');
    for (const key of SANCTION_KEYS) expect((await follow(auteurs[key], moi)).statusCode).toBe(204);
    sanction(auteurs);

    const readAll = await app.inject({
      method: 'PUT',
      url: '/api/notifications/read-state',
      headers: moi.headers,
      payload: { read: true },
    });
    expect(readAll.json()).toEqual({ unreadCount: 0 });

    // Sanctions levées : les notifications masquées reviennent non lues, la pastille avec elles.
    for (const key of SANCTION_KEYS) playerRepo.setModerationStatus(auteurs[key].playerId, 'active');
    const lifted = (await get('/api/notifications', moi)).json();
    const readByAuthor = Object.fromEntries(
      lifted.notifications.map((n: { actor: { username: string }; read: boolean }) => [
        n.actor.username,
        n.read,
      ]),
    );
    expect(readByAuthor).toEqual({
      toutlu_banni: false,
      toutlu_demain: false,
      toutlu_echue: true,
      toutlu_sans_fin: false,
    });
    expect(lifted.unreadCount).toBe(3);
  });

  it('notifications : un événement de jeu, sans auteur, n’est jamais masqué', async () => {
    const moi = await registerPlayer(app, { username: 'jeu_moi' });
    const banni = await registerPlayer(app, { username: 'jeu_banni' });
    expect((await follow(banni, moi)).statusCode).toBe(204);
    await notificationRepo.addGameEvent(
      moi.playerId,
      { type: 'achievement', data: { trophy: { id: 'first-activity', name: 'Premier pas' } } },
      'first-activity',
    );
    playerRepo.setModerationStatus(banni.playerId, 'banned');

    const inbox = (await get('/api/notifications', moi)).json();
    expect(inbox).toEqual({
      unreadCount: 1,
      notifications: [
        expect.objectContaining({
          type: 'achievement',
          read: false,
          data: { trophy: { id: 'first-activity', name: 'Premier pas' } },
        }),
      ],
    });

    // « Tout marquer comme lu » lit l'événement de jeu, pas le suivi masqué.
    const readAll = await app.inject({
      method: 'PUT',
      url: '/api/notifications/read-state',
      headers: moi.headers,
      payload: { read: true },
    });
    expect(readAll.json()).toEqual({ unreadCount: 0 });

    // Sanction levée : le suivi revient non lu, l'événement de jeu reste lu.
    playerRepo.setModerationStatus(banni.playerId, 'active');
    const lifted = (await get('/api/notifications', moi)).json();
    expect(
      lifted.notifications.map((n: { type: string; read: boolean }) => [n.type, n.read]),
    ).toEqual(
      expect.arrayContaining([
        ['follow', false],
        ['achievement', true],
      ]),
    );
    expect(lifted.notifications).toHaveLength(2);
    expect(lifted.unreadCount).toBe(1);
  });
});
