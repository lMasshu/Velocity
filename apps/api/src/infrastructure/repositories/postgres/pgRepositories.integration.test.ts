import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DuplicateActivityError } from '../../../core/ports/activityRepository.js';
import { PlayerConflictError } from '../../../core/ports/playerRepository.js';
import { PgActivityRepository } from './pgActivityRepo.js';
import { PgPlayerRepository } from './pgPlayerRepo.js';
import { PgSocialRepository } from './pgSocialRepo.js';
import { PgModerationRepository } from './pgModerationRepo.js';
import { PgNotificationRepository } from './pgNotificationRepo.js';
import { PgPrivateMessageRepository } from './pgPrivateMessageRepo.js';
import { PgAvatarRepository } from './pgAvatarRepo.js';
import { PgDailyQuestRepository } from './pgDailyQuestRepo.js';
import { newDailyQuest } from '../../../core/services/dailyQuest.js';
import {
  computeActivityXp,
  type ActivityXp,
  type XpContext,
} from '../../../core/services/xpRules.js';
import { recordedActivity } from '../../../test/recordingFixture.js';

/** Barème fixe pour les tests qui ne portent que sur la transaction. */
const fixedXp = (xpEarned: number) => (): ActivityXp => ({
  xpEarned,
  creditedMinutes: 30,
  weeklyBonus: false,
});

/**
 * Tests sur une vraie base PostGIS (schéma database/init.sql).
 * Depuis la racine, `npm run check -- --recette` crée une base PostGIS jetable.
 * Pour un lancement manuel, renseigner TEST_DATABASE_URL avec une base de test dédiée.
 * Sans cette variable, la suite est ignorée.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('dépôts PostgreSQL', () => {
  let pool: pg.Pool;
  let players: PgPlayerRepository;
  let activities: PgActivityRepository;
  let social: PgSocialRepository;
  let notifications: PgNotificationRepository;
  let avatars: PgAvatarRepository;
  const tag = randomUUID().slice(0, 8);
  const email = (name: string) => `${name}.${tag}@integration.test`;

  beforeAll(() => {
    pool = new pg.Pool({ connectionString: url });
    players = new PgPlayerRepository(pool);
    activities = new PgActivityRepository(pool);
    social = new PgSocialRepository(pool);
    notifications = new PgNotificationRepository(pool);
    avatars = new PgAvatarRepository(pool);
  });

  it('retrouve une conversation sur une nouvelle connexion et dédoublonne deux envois concurrents', async () => {
    const alice = await players.create({
      email: email('message_alice'), username: `message_alice_${tag}`, passwordHash: 'x', auth0Sub: null,
    });
    const bob = await players.create({
      email: email('message_bob'), username: `message_bob_${tag}`, passwordHash: 'x', auth0Sub: null,
    });
    const camille = await players.create({
      email: email('message_camille'), username: `message_camille_${tag}`, passwordHash: 'x', auth0Sub: null,
    });
    const writer = new PgPrivateMessageRepository(pool);
    const secondPool = new pg.Pool({ connectionString: url });
    const reopened = new PgPrivateMessageRepository(secondPool);
    try {
      await social.follow(alice.id, bob.id);
      expect(await reopened.list(alice.id, bob.id, undefined, 10)).toBeNull();
      await social.follow(bob.id, alice.id);
      expect(await reopened.list(alice.id, bob.id, undefined, 10)).toEqual([]);

      const input = {
        senderId: alice.id, recipientId: bob.id, clientMessageId: randomUUID(), text: 'Salut !',
      };
      const [message, retry] = await Promise.all([writer.send(input), reopened.send(input)]);
      expect(message).toMatchObject({ senderId: alice.id, text: 'Salut !' });
      expect(retry).toEqual(message);
      expect(await writer.send({ ...input, text: 'Un autre texte' })).toBe('conflict');

      const response = await reopened.send({
        senderId: bob.id, recipientId: alice.id, clientMessageId: randomUUID(), text: 'À demain.',
      });
      expect(typeof response).toBe('object');
      if (typeof response === 'string') throw new Error('Réponse à la conversation non enregistrée.');
      if (typeof message === 'string') throw new Error('Premier message non enregistré.');
      // « Vu » sur les seuls messages du lecteur, encore non lus.
      expect(await reopened.list(bob.id, alice.id, undefined, 10)).toEqual([{ ...response, seen: false }, message]);
      expect(await reopened.list(alice.id, bob.id, response.id, 10)).toEqual([{ ...message, seen: false }]);
      expect(await reopened.list(camille.id, bob.id, undefined, 10)).toBeNull();
      expect(await reopened.countUnread(bob.id)).toBe(1);
      const inbox = await reopened.inbox(bob.id, undefined, 10);
      expect(inbox).toMatchObject([
        { conversation: { peer: { id: alice.id }, lastMessage: response, unreadCount: 1 } },
      ]);
      expect(await reopened.inbox(bob.id, inbox[0].position, 10)).toEqual([]);
      expect(await reopened.markRead(bob.id, alice.id, response.id)).toBe('marked');
      // Déjà lu : rien à marquer, donc rien à signaler.
      expect(await reopened.markRead(bob.id, alice.id, response.id)).toBe('unchanged');
      expect(await writer.countUnread(bob.id)).toBe(0);
      expect(await writer.countUnread(alice.id)).toBe(1);
      expect((await writer.list(alice.id, bob.id, undefined, 10))?.map((item) => item.seen)).toEqual([undefined, true]);
      expect((await writer.list(bob.id, alice.id, undefined, 10))?.map((item) => item.seen)).toEqual([false, undefined]);

      await social.follow(camille.id, bob.id);
      await social.follow(bob.id, camille.id);
      expect(await reopened.list(camille.id, bob.id, response.id, 10)).toEqual([]);

      await social.unfollow(alice.id, bob.id);
      expect(await reopened.list(bob.id, alice.id, undefined, 10)).toBeNull();
      expect(await reopened.send(input)).toBe('forbidden');
    } finally {
      await secondPool.end();
    }
  });

  it('fige le réglage « Vu » du lecteur à la lecture et ne le montre que si les deux l’ont actif (#222)', async () => {
    const alice = await players.create({
      email: email('receipt_alice'), username: `receipt_alice_${tag}`, passwordHash: 'x', auth0Sub: null,
    });
    const bob = await players.create({
      email: email('receipt_bob'), username: `receipt_bob_${tag}`, passwordHash: 'x', auth0Sub: null,
    });
    expect(alice.readReceipts).toBe(true);
    await social.follow(alice.id, bob.id);
    await social.follow(bob.id, alice.id);
    const messages = new PgPrivateMessageRepository(pool);
    const send = async (text: string) => {
      const sent = await messages.send({
        senderId: alice.id, recipientId: bob.id, clientMessageId: randomUUID(), text,
      });
      if (typeof sent === 'string') throw new Error(`Message « ${text} » non enregistré.`);
      return sent;
    };
    const seenByAlice = async () =>
      (await messages.list(alice.id, bob.id, undefined, 10))?.map((message) => message.seen);

    // Lu par Bob « Vu » coupé : compté comme lu, sans « Vu », même une fois rallumé.
    expect((await players.updateReadReceipts(bob.id, false)).readReceipts).toBe(false);
    const first = await send('Tu viens ?');
    expect(await messages.markRead(bob.id, alice.id, first.id)).toBe('marked');
    expect(await messages.countUnread(bob.id)).toBe(0);
    expect(await seenByAlice()).toEqual([undefined]);

    await players.updateReadReceipts(bob.id, true);
    const second = await send('À 9 h ?');
    expect(await messages.markRead(bob.id, alice.id, second.id)).toBe('marked');
    expect(await seenByAlice()).toEqual([true, false]);

    // Réciproque : Alice coupe, et ne voit plus aucun « Vu ».
    await players.updateReadReceipts(alice.id, false);
    expect(await seenByAlice()).toEqual([undefined, undefined]);

    // Bob lit pendant que l'expéditrice a coupé : rallumer ne lui révèle pas cette lecture.
    const third = await send('Finalement 10 h');
    expect(await messages.markRead(bob.id, alice.id, third.id)).toBe('marked');
    await players.updateReadReceipts(alice.id, true);
    expect(await seenByAlice()).toEqual([false, true, false]);
  });

  afterAll(async () => {
    // Les activités partent en cascade avec les joueurs.
    await pool.query(`DELETE FROM players WHERE email LIKE $1`, [`%.${tag}@integration.test`]);
    await pool.end();
  });

  it('calcule les agrégats du profil sur la période et respecte le suivi', async () => {
    const viewer = await players.create({
      email: email('profile_viewer'), username: `profile_viewer_${tag}`, passwordHash: 'x', auth0Sub: null,
    });
    const peer = await players.create({
      email: email('profile_peer'), username: `profile_peer_${tag}`, passwordHash: 'x', auth0Sub: null,
    });
    const from = new Date('2026-11-01T00:00:00Z');
    const to = new Date('2026-12-01T00:00:00Z');
    await activities.create({
      id: randomUUID(), playerId: peer.id, activityType: 'run', startedAt: from,
      endedAt: new Date('2026-11-01T00:20:00Z'), durationSeconds: 1200,
      distanceMeters: 2500, elevationGainMeters: 10, coordinates: [],
      createdAt: from,
    });
    await activities.create({
      id: randomUUID(), playerId: peer.id, activityType: 'run', startedAt: to,
      endedAt: new Date('2026-12-01T00:20:00Z'), durationSeconds: 1200,
      distanceMeters: 5000, elevationGainMeters: 10, coordinates: [],
      createdAt: to,
    });
    expect(await social.profileDetails(viewer.id, peer.id, from, to)).toMatchObject({
      following: false, followerCount: 0, activitySummary: null,
    });
    await social.follow(viewer.id, peer.id);
    await social.follow(peer.id, viewer.id);
    expect(await social.profileDetails(viewer.id, peer.id, from, to)).toEqual({
      following: true, followsMe: true, followerCount: 1, followingCount: 1,
      activitySummary: { activityCount: 1, distanceMeters: 2500, durationSeconds: 1200 },
    });
    await social.unfollow(viewer.id, peer.id);
    expect((await social.profileDetails(viewer.id, peer.id, from, to)).activitySummary).toBeNull();
  });

  it('crée un joueur, le retrouve par e-mail sans tenir compte de la casse et refuse les doublons', async () => {
    const created = await players.create({
      email: email('lea'),
      username: `lea_${tag}`,
      passwordHash: 'scrypt$1$1$1$c2Vs$aGFzaA==',
      auth0Sub: null,
    });

    expect(created).toMatchObject({ level: 1, experience: 0, auth0Sub: null });
    expect((await players.findByEmail(email('LEA').toUpperCase()))?.id).toBe(created.id);
    await expect(
      players.create({ email: email('lea'), username: `autre_${tag}`, passwordHash: 'x', auth0Sub: null }),
    ).rejects.toMatchObject({ field: 'email' });
    await expect(
      players.create({ email: email('autre'), username: `lea_${tag}`, passwordHash: 'x', auth0Sub: null }),
    ).rejects.toBeInstanceOf(PlayerConflictError);
  });

  it('conserve un seul résultat de quête malgré deux connexions concurrentes', async () => {
    const player = await players.create({
      email: email('quest'), username: `quest_${tag}`, passwordHash: 'x', auth0Sub: null,
    });
    const repo = new PgDailyQuestRepository(pool);
    const otherPool = new pg.Pool({ connectionString: url });
    try {
      const otherRepo = new PgDailyQuestRepository(otherPool);
      const now = Date.parse('2026-11-26T12:00:00Z');
      const goal = { type: 'distance', meters: 3000 } as const;
      const first = newDailyQuest(goal, 300, now);
      const second = newDailyQuest(goal, 300, now);
      const starts = await Promise.all([repo.start(player.id, first), otherRepo.start(player.id, second)]);
      expect(starts.filter(Boolean)).toHaveLength(1);
      const active = starts[0] ? first : second;
      const finishes = await Promise.all([
        repo.finish(player.id, active, 'completed', now + 1),
        otherRepo.finish(player.id, active, 'completed', now + 1),
      ]);
      expect(finishes.filter(Boolean)).toHaveLength(1);
      expect(await otherRepo.get(player.id, active.day)).toMatchObject({ id: active.id, status: 'completed' });
      expect(await repo.start(player.id, newDailyQuest(goal, 300, now + 600_000))).toBe(false);
    } finally {
      await otherPool.end();
    }
  });

  it('ajoute l’XP de façon atomique, même en parallèle', async () => {
    const player = await players.create({
      email: email('xp'),
      username: `xp_${tag}`,
      passwordHash: null,
      auth0Sub: `google-oauth2|${tag}`,
    });

    await Promise.all(Array.from({ length: 10 }, () => players.addExperience(player.id, 150)));

    const updated = await players.findById(player.id);
    expect(updated).toMatchObject({ experience: 1500, level: 2 });
    expect((await players.findByAuth0Sub(`google-oauth2|${tag}`))?.id).toBe(player.id);
  });

  it('annule l’insertion de la course si PostgreSQL refuse le crédit d’XP', async () => {
    const player = await players.create({
      email: email('xp_retry'),
      username: `xp_retry_${tag}`,
      passwordHash: 'x',
      auth0Sub: null,
    });
    const activity = {
      id: randomUUID(),
      playerId: player.id,
      activityType: 'run' as const,
      startedAt: new Date('2026-11-26T12:00:00Z'),
      endedAt: new Date('2026-11-26T12:30:00Z'),
      durationSeconds: 1800,
      distanceMeters: 5000,
      elevationGainMeters: 0,
      coordinates: [],
      createdAt: new Date(),
    };

    await pool.query('UPDATE players SET experience = $2 WHERE id = $1', [player.id, 2_147_483_647]);
    await expect(activities.createWithExperience(activity, fixedXp(500))).rejects.toMatchObject({
      code: '22003',
    });
    expect(await activities.findById(activity.id)).toBeNull();

    await pool.query('UPDATE players SET experience = 0 WHERE id = $1', [player.id]);
    const attempts = await Promise.allSettled([
      activities.createWithExperience(activity, fixedXp(500)),
      activities.createWithExperience(activity, fixedXp(500)),
    ]);
    expect(attempts.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(await players.findById(player.id)).toMatchObject({ experience: 500 });
    expect(await activities.findByPlayerId(player.id)).toHaveLength(1);
  });

  it('bloque en retirant les suivis, cache les deux joueurs et enregistre un signalement', async () => {
    const moderation = new PgModerationRepository(pool);
    const [a, b] = await Promise.all(
      ['blk_a', 'blk_b'].map((name) =>
        players.create({ email: email(name), username: `${name}_${tag}`, passwordHash: 'x', auth0Sub: null }),
      ),
    );
    await social.follow(a.id, b.id);
    await social.follow(b.id, a.id);

    await moderation.block(a.id, b.id);
    await moderation.block(a.id, b.id); // déjà bloqué : sans effet
    expect(await social.listFollowing(a.id)).toEqual([]);
    expect(await social.listFollowing(b.id)).toEqual([]);
    expect(await moderation.hiddenPlayerIds(a.id)).toEqual([b.id]);
    expect(await moderation.hiddenPlayerIds(b.id)).toEqual([a.id]);
    expect((await moderation.listBlocked(a.id)).map((p) => p.id)).toEqual([b.id]);
    expect(await moderation.listBlocked(b.id)).toEqual([]);

    await moderation.report({ reporterId: a.id, reportedId: b.id, reason: 'harassment', message: null });
    const { rows } = await pool.query(
      'SELECT reason, message, status FROM player_reports WHERE reporter_id = $1',
      [a.id],
    );
    expect(rows).toEqual([{ reason: 'harassment', message: null, status: 'open' }]);
    await expect(
      moderation.report({ reporterId: a.id, reportedId: b.id, reason: 'curling' as 'spam', message: null }),
    ).rejects.toMatchObject({ code: '23514' });

    expect(await moderation.unblock(b.id, a.id)).toBe(false);
    expect(await moderation.unblock(a.id, b.id)).toBe(true);
    expect(await moderation.hiddenPlayerIds(b.id)).toEqual([]);
  });

  it('enregistre le sport pratiqué et une sortie de trail', async () => {
    const player = await players.create({
      email: email('sport'),
      username: `sport_${tag}`,
      passwordHash: 'x',
      auth0Sub: null,
    });
    expect(player.practicedSport).toBeNull();
    expect(await players.updatePracticedSport(player.id, 'ultra-trail')).toMatchObject({
      practicedSport: 'ultra-trail',
    });
    expect((await players.findById(player.id))?.practicedSport).toBe('ultra-trail');
    // Visibilité : public par défaut, privé au choix, valeur inconnue refusée par la base.
    expect(player.accountVisibility).toBe('public');
    expect(await players.updateAccountVisibility(player.id, 'private')).toMatchObject({
      accountVisibility: 'private',
    });
    await expect(
      pool.query("UPDATE players SET account_visibility = 'secret' WHERE id = $1", [player.id]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      pool.query("UPDATE players SET practiced_sport = 'curling' WHERE id = $1", [player.id]),
    ).rejects.toMatchObject({ code: '23514' });

    const trail = {
      id: randomUUID(),
      playerId: player.id,
      activityType: 'trail' as const,
      startedAt: new Date('2026-11-26T08:00:00Z'),
      endedAt: new Date('2026-11-26T09:00:00Z'),
      durationSeconds: 3600,
      distanceMeters: 9000,
      elevationGainMeters: 450,
      coordinates: [],
      createdAt: new Date(),
    };
    const saved = await activities.createWithExperience(trail, (context) =>
      computeActivityXp(trail, context),
    );
    expect(saved.activity).toMatchObject({ activityType: 'trail', xpEarned: 165 });
  });

  it('calcule l’XP d’après la journée et la semaine lues en base, à l’heure française', async () => {
    const player = await players.create({
      email: email('xp_day'),
      username: `xp_day_${tag}`,
      passwordHash: 'x',
      auth0Sub: null,
    });
    const contexts: XpContext[] = [];
    const save = (startedAt: string, minutes: number) => {
      const start = new Date(startedAt);
      const activity = {
        id: randomUUID(),
        playerId: player.id,
        activityType: 'run' as const,
        startedAt: start,
        endedAt: new Date(start.getTime() + minutes * 60_000),
        durationSeconds: minutes * 60,
        distanceMeters: minutes * 166,
        elevationGainMeters: 0,
        coordinates: [],
        createdAt: new Date(),
      };
      return activities.createWithExperience(activity, (context) => {
        contexts.push(context);
        return computeActivityXp(activity, context);
      });
    };

    // Lundi 30 novembre 2026 (heure de Paris) : 1 h, puis 30 min le soir.
    expect((await save('2026-11-30T09:00:00Z', 60)).activity.xpEarned).toBe(120);
    expect((await save('2026-11-30T17:00:00Z', 30)).activity.xpEarned).toBe(60);
    expect(contexts[1]).toMatchObject({ dayAlreadyActive: true, activeDaysThisWeek: 1 });
    // Mardi 0 h 30 à Paris (lundi 23 h 30 UTC) : un autre jour actif.
    expect((await save('2026-11-30T23:30:00Z', 30)).activity.xpEarned).toBe(60);
    expect(contexts[2]).toMatchObject({ dayAlreadyActive: false, activeDaysThisWeek: 1 });
    // Mercredi : 3e jour actif, bonus de régularité versé une seule fois.
    expect((await save('2026-12-02T09:00:00Z', 30)).activity.xpEarned).toBe(160);
    expect((await save('2026-12-02T17:00:00Z', 30)).activity.xpEarned).toBe(60);
    expect(contexts[4]).toMatchObject({ weeklyBonusGranted: true, activeDaysThisWeek: 3 });

    expect(await players.findById(player.id)).toMatchObject({ experience: 460 });
    const [latest] = await activities.findByPlayerId(player.id, 1);
    expect(latest.xpEarned).toBe(60);
    const summaries = await activities.findSummariesBetween(
      player.id,
      new Date('2026-11-29T23:00:00Z'),
      new Date('2026-12-06T23:00:00Z'),
      10,
    );
    expect(summaries.map((summary) => summary.xpEarned).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([
      60, 60, 60, 120, 160,
    ]);
  });

  it('confirme une ancienne tentative remplacée sans modifier un autre jour', async () => {
    const player = await players.create({
      email: email('latequest'), username: `latequest_${tag}`, passwordHash: 'x', auth0Sub: null,
    });
    const repo = new PgDailyQuestRepository(pool);
    const now = Date.parse('2026-11-26T12:00:00Z');
    const goal = { type: 'distance', meters: 3000 } as const;
    const old = { ...newDailyQuest({ type: 'swim', meters: 500 }, 300, now, 'swim'), rewardXp: 200 };
    const replacement = newDailyQuest(goal, 300, old.expiresAt + 1);
    const next = newDailyQuest(goal, 300, now + 86_400_000);
    expect(await repo.start(player.id, old)).toBe(true);
    expect(await repo.start(player.id, replacement)).toBe(true);
    expect(await repo.start(player.id, next)).toBe(true);
    expect(await repo.get(player.id, old.day, old.id)).toEqual(old);
    expect(await repo.findSwimAttempt(player.id, old.day, now, now + 100_000)).toBeNull();
    expect(await repo.findSwimAttempt(player.id, old.day, now + 1000, old.expiresAt + 1)).toBeNull();
    expect(await repo.findSwimAttempt(player.id, old.day, now + 1000, old.expiresAt)).toEqual(old);
    const credit = vi.spyOn(PgPlayerRepository.prototype, 'addExperience')
      .mockRejectedValueOnce(new Error('Crédit indisponible'));
    try {
      await expect(repo.finish(player.id, old, 'completed', next.startedAt))
        .rejects.toThrow('Crédit indisponible');
    } finally {
      credit.mockRestore();
    }
    expect(await repo.get(player.id, old.day, old.id)).toEqual(old);
    const completions = await Promise.all([
      repo.finish(player.id, old, 'completed', next.startedAt),
      repo.finish(player.id, old, 'completed', next.startedAt),
    ]);
    expect(completions.sort()).toEqual([false, true]);
    expect(await repo.findSwimAttempt(player.id, old.day, now + 1000, old.expiresAt)).toBeNull();
    expect(await repo.get(player.id, old.day)).toMatchObject({ id: old.id, status: 'completed', xpEarned: 200 });
    expect((await players.findById(player.id))?.experience).toBe(200);
    expect(await repo.get(player.id, next.day)).toEqual(next);
  });

  it('stocke le tracé en PostGIS, refuse une séance de montre déjà importée et liste sans l’enregistrement brut', async () => {
    const player = await players.create({
      email: email('run'),
      username: `run_${tag}`,
      passwordHash: 'x',
      auth0Sub: null,
    });
    const base = {
      playerId: player.id,
      activityType: 'run' as const,
      startedAt: new Date('2026-11-16T07:00:00Z'),
      endedAt: new Date('2026-11-16T08:00:00Z'),
      durationSeconds: 3600,
      distanceMeters: 10350.6,
      elevationGainMeters: 12,
      createdAt: new Date(),
    };

    const { recording } = recordedActivity();
    const withTrack = await activities.create({
      ...base,
      id: randomUUID(),
      coordinates: [
        [2.35, 48.85],
        [2.36, 48.86],
      ],
      recording,
    });
    expect(withTrack.coordinates).toEqual([
      [2.35, 48.85],
      [2.36, 48.86],
    ]);
    expect(withTrack.distanceMeters).toBe(10351);

    const external = {
      source: 'health-connect' as const,
      id: `hc-${tag}`,
      deviceName: 'Garmin Forerunner 255',
    };
    const imported = await activities.create({
      ...base,
      id: randomUUID(),
      coordinates: [],
      external,
      startedAt: new Date('2026-11-17T07:00:00Z'),
      endedAt: new Date('2026-11-17T08:00:00Z'),
    });
    expect(imported.coordinates).toEqual([]);
    expect(imported.external).toEqual(external);
    await expect(
      activities.create({ ...base, id: randomUUID(), coordinates: [], external }),
    ).rejects.toEqual(new DuplicateActivityError(imported.id));

    const history = await activities.findByPlayerId(player.id);
    // Séance montre du 17/11 avant la course téléphone du 16/11.
    expect(history.map((a) => a.id)).toEqual([imported.id, withTrack.id]);
    // La liste garde le tracé (vignettes), pas l'enregistrement brut, relu par le détail.
    expect(history[1]).not.toHaveProperty('recording');
    expect(history[1].coordinates).toEqual(withTrack.coordinates);
    expect((await activities.findById(withTrack.id))?.recording).toEqual(recording);
    expect(await activities.findById('pas-un-uuid')).toBeNull();

    const summaries = await activities.findSummariesBetween(
      player.id,
      new Date('2026-11-17T00:00:00Z'),
      new Date('2026-11-18T00:00:00Z'),
      100,
    );
    expect(summaries.map((a) => a.id)).toEqual([imported.id]);
    expect(summaries[0]).not.toHaveProperty('coordinates');
    expect(summaries[0].external?.deviceName).toBe('Garmin Forerunner 255');
  });

  it('suit et ne suit plus un joueur, sans doublon ni auto-suivi', async () => {
    const [moi, ami] = await Promise.all([
      players.create({ email: email('moi'), username: `moi_${tag}`, passwordHash: 'x', auth0Sub: null }),
      players.create({ email: email('ami'), username: `ami_${tag}`, passwordHash: 'x', auth0Sub: null }),
    ]);
    await social.follow(moi.id, ami.id);
    await social.follow(moi.id, ami.id);
    expect((await social.listFollowing(moi.id)).map((p) => p.id)).toEqual([ami.id]);
    expect(await social.listFollowing(ami.id)).toEqual([]);
    await expect(social.follow(moi.id, moi.id)).rejects.toThrow();

    const found = await social.searchPlayers(`AMI_${tag}`, moi.id, 50);
    expect(found.map((p) => p.username)).toEqual([`ami_${tag}`]);
    expect(found[0]).not.toHaveProperty('email');
    expect(await social.searchPlayers(`moi_${tag}`, moi.id, 50)).toEqual([]);
    // Les jokers de LIKE sont cherchés littéralement.
    expect(await social.searchPlayers('%', moi.id, 50)).toEqual([]);

    await social.unfollow(moi.id, ami.id);
    expect(await social.listFollowing(moi.id)).toEqual([]);
  });

  it('renvoie le sport pratiqué et la visibilité du compte dans les listes sociales', async () => {
    const [moi, ami] = await Promise.all(
      ['sport_moi', 'sport_ami'].map((name) =>
        players.create({ email: email(name), username: `${name}_${tag}`, passwordHash: 'x', auth0Sub: null }),
      ),
    );
    const [avant] = await social.searchPlayers(`sport_ami_${tag}`, moi.id, 5);
    expect(avant).toMatchObject({ practicedSport: null, accountVisibility: 'public' });

    await players.updatePracticedSport(ami.id, 'trail');
    await players.updateAccountVisibility(ami.id, 'private');
    await social.follow(moi.id, ami.id);

    const [trouve] = await social.searchPlayers(`sport_ami_${tag}`, moi.id, 5);
    expect(trouve).toMatchObject({ practicedSport: 'trail', accountVisibility: 'private' });
    expect(await social.listFollowing(moi.id)).toEqual([
      expect.objectContaining({ id: ami.id, practicedSport: 'trail', accountVisibility: 'private' }),
    ]);
  });

  it('additionne la distance de la semaine pour moi et les joueurs que je suis', async () => {
    const [moi, ami, autre] = await Promise.all(
      ['lb_moi', 'lb_ami', 'lb_autre'].map((name) =>
        players.create({ email: email(name), username: `${name}_${tag}`, passwordHash: 'x', auth0Sub: null }),
      ),
    );
    await social.follow(moi.id, ami.id);
    const sortie = (playerId: string, day: number, km: number, activityType: 'run' | 'bike' = 'run') =>
      activities.create({
        id: randomUUID(),
        playerId,
        activityType,
        startedAt: new Date(Date.UTC(2026, 10, day, 8)),
        endedAt: new Date(Date.UTC(2026, 10, day, 9)),
        durationSeconds: 3600,
        distanceMeters: km * 1000,
        elevationGainMeters: 0,
        coordinates: [],
        createdAt: new Date(),
      });
    await sortie(ami.id, 16, 5);
    await sortie(ami.id, 18, 7);
    await sortie(ami.id, 9, 50); // semaine précédente
    await sortie(autre.id, 17, 30); // pas suivi
    await sortie(ami.id, 17, 40, 'bike');

    const weekFrom = new Date(Date.UTC(2026, 10, 16));
    const weekTo = new Date(Date.UTC(2026, 10, 23));
    const rows = await social.friendsStatsBetween(moi.id, [], weekFrom, weekTo);
    const byId = new Map(rows.map((r) => [r.player.id, r]));
    expect(rows).toHaveLength(2);
    expect(byId.get(ami.id)).toMatchObject({ distanceMeters: 52_000, activityCount: 3, contribution: 0 });
    expect(byId.get(moi.id)).toMatchObject({
      distanceMeters: 0,
      activityCount: 0,
      progressPoints: 0,
      contribution: 0,
    });
    expect(byId.has(autre.id)).toBe(false);

    // Filtre de sport : le vélo ne se mélange plus à la course.
    const runOnly = await social.friendsStatsBetween(moi.id, [], weekFrom, weekTo, 'run');
    expect(runOnly.find((r) => r.player.id === ami.id)).toMatchObject({
      distanceMeters: 12_000,
      activityCount: 2,
    });
  });

  it('renvoie les sorties des joueurs suivis, la plus récente en premier', async () => {
    const [moi, ami, autre] = await Promise.all(
      ['feed_moi', 'feed_ami', 'feed_autre'].map((name) =>
        players.create({ email: email(name), username: `${name}_${tag}`, passwordHash: 'x', auth0Sub: null }),
      ),
    );
    await social.follow(moi.id, ami.id);
    const sortie = (playerId: string, day: number) =>
      activities.create({
        id: randomUUID(),
        playerId,
        activityType: 'bike',
        startedAt: new Date(Date.UTC(2026, 10, day, 8)),
        endedAt: new Date(Date.UTC(2026, 10, day, 9)),
        durationSeconds: 3600,
        distanceMeters: 30_000,
        elevationGainMeters: 120,
        coordinates: [
          [2.35, 48.85],
          [2.36, 48.86],
        ],
        createdAt: new Date(),
      });
    await sortie(ami.id, 12);
    await sortie(ami.id, 15);
    await sortie(autre.id, 16);
    await sortie(moi.id, 17);

    const feed = await social.friendsActivities(moi.id, [], 10);
    expect(feed.map((a) => a.startedAt.getUTCDate())).toEqual([15, 12]);
    expect(feed[0]).toMatchObject({
      activityType: 'bike',
      distanceMeters: 30_000,
      elevationGainMeters: 120,
      player: { id: ami.id, username: `feed_ami_${tag}` },
    });
    expect(feed[0]).not.toHaveProperty('coordinates');
    // Carte cachée par défaut : le tracé n'est même pas lu.
    expect(feed[0].track).toBeNull();
    expect(await social.friendsActivities(moi.id, [], 1)).toHaveLength(1);

    // Carte montrée : tracé allégé par PostGIS, extrémités conservées, et réglage pour le masque.
    await players.updateTrackPrivacy(ami.id, { visibility: 'followers', maskMeters: 100 });
    const [shared] = await social.friendsActivities(moi.id, [], 1);
    expect(shared.track).toEqual([
      [2.35, 48.85],
      [2.36, 48.86],
    ]);
    expect(shared.trackPrivacy).toMatchObject({ visibility: 'followers', maskMeters: 100 });
  });

  it("réserve le fil et le classement d'un compte privé à ses amis réciproques, sans les exclus", async () => {
    const [moi, prive, amiPrive, exclu] = await Promise.all(
      ['priv_moi', 'priv_prive', 'priv_ami', 'priv_exclu'].map((name) =>
        players.create({ email: email(name), username: `${name}_${tag}`, passwordHash: 'x', auth0Sub: null }),
      ),
    );
    await players.updateAccountVisibility(prive.id, 'private');
    await players.updateAccountVisibility(amiPrive.id, 'private');
    for (const followed of [prive, amiPrive, exclu]) await social.follow(moi.id, followed.id);
    await social.follow(amiPrive.id, moi.id);
    const sortie = (playerId: string, day: number) =>
      activities.create({
        id: randomUUID(),
        playerId,
        activityType: 'run',
        startedAt: new Date(Date.UTC(2026, 10, day, 8)),
        endedAt: new Date(Date.UTC(2026, 10, day, 9)),
        durationSeconds: 3600,
        distanceMeters: 10_000,
        elevationGainMeters: 0,
        coordinates: [],
        createdAt: new Date(),
      });
    // Les sorties masquées sont les plus récentes : le filtre doit passer avant la limite.
    for (let day = 10; day <= 14; day += 1) await sortie(prive.id, day);
    await sortie(exclu.id, 15);
    await sortie(amiPrive.id, 5);

    const feed = await social.friendsActivities(moi.id, [exclu.id], 1);
    expect(feed.map((a) => a.player.id)).toEqual([amiPrive.id]);

    const rows = await social.friendsStatsBetween(
      moi.id,
      [exclu.id],
      new Date(Date.UTC(2026, 10, 1)),
      new Date(Date.UTC(2026, 11, 1)),
    );
    expect(rows.map((r) => r.player.id).sort()).toEqual([moi.id, amiPrive.id].sort());
  });

  it('trouve les joueurs ayant commencé une sortie dans un rayon donné (PostGIS)', async () => {
    // Coin isolé du Pacifique : aucune donnée existante ne s'y trouve.
    const ICI: [number, number] = [-150, -40];
    const [moi, voisin, lointain, voisinPrive] = await Promise.all(
      ['geo_moi', 'geo_voisin', 'geo_loin', 'geo_prive'].map((name) =>
        players.create({ email: email(name), username: `${name}_${tag}`, passwordHash: 'x', auth0Sub: null }),
      ),
    );
    // Un compte privé ne révèle pas sa zone de départ par les suggestions.
    await players.updateAccountVisibility(voisinPrive.id, 'private');
    const sortie = (playerId: string, from: [number, number], day: number) =>
      activities.create({
        id: randomUUID(),
        playerId,
        activityType: 'run',
        startedAt: new Date(Date.UTC(2026, 10, day, 8)),
        endedAt: new Date(Date.UTC(2026, 10, day, 9)),
        durationSeconds: 3600,
        distanceMeters: 5000,
        elevationGainMeters: 0,
        coordinates: [from, [from[0] + 0.01, from[1]]],
        createdAt: new Date(),
      });
    await sortie(moi.id, ICI, 1);
    await sortie(voisin.id, [ICI[0] + 0.05, ICI[1]], 2); // ~4 km
    await sortie(voisin.id, ICI, 3);
    await sortie(lointain.id, [ICI[0] + 1, ICI[1]], 4); // ~85 km
    await sortie(voisinPrive.id, ICI, 5);

    const starts = await social.activityStarts(moi.id, 10);
    expect(starts).toEqual([
      { longitude: ICI[0], latitude: ICI[1], startedAt: new Date(Date.UTC(2026, 10, 1, 8)) },
    ]);

    const near = await social.playersActiveNear(
      { longitude: ICI[0], latitude: ICI[1] },
      10_000,
      [moi.id],
      10,
    );
    expect(near.map((n) => [n.player.id, n.activityCount])).toEqual([[voisin.id, 2]]);
  });

  it('suggère mes abonnés non suivis et les joueurs suivis par mes amis réciproques', async () => {
    const [moi, fanAncien, fanRecent, amiB, amiA, unilateral, cible, autre, secret, exclu] = await Promise.all(
      ['sg_moi', 'sg_fan_ancien', 'sg_fan_recent', 'sg_ami_b', 'sg_ami_a', 'sg_unilateral', 'sg_cible', 'sg_autre', 'sg_secret', 'sg_exclu'].map(
        (name) =>
          players.create({ email: email(name), username: `${name}_${tag}`, passwordHash: 'x', auth0Sub: null }),
      ),
    );
    await social.follow(fanAncien.id, moi.id);
    await social.follow(fanRecent.id, moi.id);
    for (const ami of [amiA, amiB]) {
      await social.follow(moi.id, ami.id);
      await social.follow(ami.id, moi.id);
    }
    await social.follow(moi.id, unilateral.id);
    await social.follow(amiA.id, cible.id);
    await social.follow(amiB.id, cible.id);
    await social.follow(amiA.id, autre.id);
    await social.follow(amiA.id, exclu.id);
    await social.follow(amiA.id, unilateral.id); // déjà suivi par moi
    await social.follow(unilateral.id, secret.id); // il ne me suit pas : ses abonnements restent privés

    const followers = await social.followersNotFollowedBack(moi.id, [moi.id], 10);
    expect(followers.map((p) => p.id)).toEqual([fanRecent.id, fanAncien.id]);
    expect(followers[0]).not.toHaveProperty('email');
    expect((await social.followersNotFollowedBack(moi.id, [fanRecent.id], 10)).map((p) => p.id)).toEqual([
      fanAncien.id,
    ]);

    const viaFriends = await social.followedByMutualFriends(moi.id, [exclu.id], 10);
    expect(viaFriends.map((s) => [s.player.id, s.mutualCount, s.viaUsername])).toEqual([
      [cible.id, 2, `sg_ami_a_${tag}`],
      [autre.id, 1, `sg_ami_a_${tag}`],
    ]);
    expect(await social.followedByMutualFriends(moi.id, [], 1)).toHaveLength(1);
    // Compte privé : ses abonnés ne sont pas dévoilés à un non-ami.
    await players.updateAccountVisibility(cible.id, 'private');
    expect((await social.followedByMutualFriends(moi.id, [exclu.id], 10)).map((s) => s.player.id)).toEqual([
      autre.id,
    ]);
    expect(await social.followersNotFollowedBack('pas-un-uuid', [], 10)).toEqual([]);
  });

  it('notifications de suivi : création, ravivage, suivi en retour et lecture', async () => {
    const [moi, ami] = await Promise.all(
      ['notif_moi', 'notif_ami'].map((name) =>
        players.create({ email: email(name), username: `${name}_${tag}`, passwordHash: 'x', auth0Sub: null }),
      ),
    );
    expect(await social.follow(ami.id, moi.id)).toBe(true);
    expect(await social.follow(ami.id, moi.id)).toBe(false);
    await notifications.upsertFollow(moi.id, ami.id);
    await notifications.upsertFollow(moi.id, ami.id); // ravive, pas de doublon

    let [n] = await notifications.list(moi.id, 10);
    expect(await notifications.list(moi.id, 10)).toHaveLength(1);
    expect(n).toMatchObject({
      type: 'follow',
      read: false,
      followingBack: false,
      actor: { id: ami.id, username: `notif_ami_${tag}` },
    });
    expect(await notifications.unreadCount(moi.id)).toBe(1);

    await social.follow(moi.id, ami.id);
    [n] = await notifications.list(moi.id, 10);
    expect(n).toMatchObject({ type: 'follow', followingBack: true });

    await notifications.setRead(ami.id, [n.id], true); // pas le destinataire : ignoré
    expect(await notifications.unreadCount(moi.id)).toBe(1);
    await notifications.setRead(moi.id, [n.id, 'pas-un-uuid'], true);
    expect(await notifications.unreadCount(moi.id)).toBe(0);
    await notifications.setRead(moi.id, undefined, false);
    expect(await notifications.unreadCount(moi.id)).toBe(1);

    expect(await social.unfollow(ami.id, moi.id)).toBe(true);
    await notifications.removeFollow(moi.id, ami.id);
    expect(await notifications.list(moi.id, 10)).toEqual([]);
    expect(await social.unfollow(ami.id, moi.id)).toBe(false);
  });

  it('photo de profil : enregistrée, visible dans la vue publique, puis retirée', async () => {
    const [moi, ami] = await Promise.all(
      ['avatar_moi', 'avatar_ami'].map((name) =>
        players.create({ email: email(name), username: `${name}_${tag}`, passwordHash: 'x', auth0Sub: null }),
      ),
    );
    expect(moi.avatarUpdatedAt).toBeNull();
    const bytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );

    const updatedAt = await avatars.save(moi.id, { bytes, mime: 'image/png' });
    const stored = await avatars.find(moi.id);
    expect(stored?.mime).toBe('image/png');
    expect(stored?.bytes.equals(bytes)).toBe(true);
    expect((await players.findById(moi.id))?.avatarUpdatedAt).toEqual(updatedAt);

    const [found] = await social.searchPlayers(`avatar_moi_${tag}`, ami.id, 5);
    expect(found.avatarUrl).toBe(`/api/players/${moi.id}/avatar?v=${updatedAt.getTime()}`);

    await avatars.remove(moi.id);
    expect(await avatars.find(moi.id)).toBeNull();
    expect((await social.searchPlayers(`avatar_moi_${tag}`, ami.id, 5))[0].avatarUrl).toBeNull();
    // La base refuse un format non autorisé, même si l'application était contournée.
    await expect(
      pool.query(
        `UPDATE players SET avatar_image = $2, avatar_mime = 'image/svg+xml', avatar_updated_at = now() WHERE id = $1`,
        [moi.id, bytes],
      ),
    ).rejects.toThrow();
  });

  it('règle la carte des sorties du joueur : cachée par défaut, graine propre à chaque compte', async () => {
    const [owner, other] = await Promise.all(
      ['privacy_owner', 'privacy_other'].map((name) =>
        players.create({ email: email(name), username: `${name}_${tag}`, passwordHash: 'x', auth0Sub: null }),
      ),
    );
    expect(owner.trackPrivacy).toMatchObject({ visibility: 'owner', maskMeters: 200 });
    expect(owner.trackPrivacy?.seed).toMatch(/^[0-9a-f-]{36}$/);
    expect(owner.trackPrivacy?.seed).not.toBe(other.trackPrivacy?.seed);

    const updated = await players.updateTrackPrivacy(owner.id, { visibility: 'followers', maskMeters: 500 });
    expect(updated.trackPrivacy).toEqual({ visibility: 'followers', maskMeters: 500, seed: owner.trackPrivacy?.seed });
    expect((await players.findById(owner.id))?.trackPrivacy).toEqual(updated.trackPrivacy);
    expect((await players.findById(other.id))?.trackPrivacy?.visibility).toBe('owner');

    // La base refuse une visibilité ou un rayon hors de la liste.
    for (const statement of [
      "UPDATE players SET track_visibility = 'public' WHERE id = $1",
      'UPDATE players SET track_mask_meters = 150 WHERE id = $1',
    ]) {
      await expect(pool.query(statement, [owner.id])).rejects.toMatchObject({ code: '23514' });
    }
  });

  it('lit la relation de suivi dans les deux sens', async () => {
    const [moi, ami] = await Promise.all(
      ['relation_moi', 'relation_ami'].map((name) =>
        players.create({ email: email(name), username: `${name}_${tag}`, passwordHash: 'x', auth0Sub: null }),
      ),
    );
    expect(await social.followRelationship(moi.id, ami.id)).toEqual({ following: false, followsMe: false });

    await social.follow(moi.id, ami.id);
    expect(await social.followRelationship(moi.id, ami.id)).toEqual({ following: true, followsMe: false });
    expect(await social.followRelationship(ami.id, moi.id)).toEqual({ following: false, followsMe: true });

    await social.follow(ami.id, moi.id);
    expect(await social.followRelationship(moi.id, ami.id)).toEqual({ following: true, followsMe: true });
  });
});
