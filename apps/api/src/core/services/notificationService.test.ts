import { beforeEach, describe, expect, it } from 'vitest';
import type { Player } from '../entities/player.js';
import { InMemoryActivityRepository } from '../../infrastructure/repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryNotificationRepository } from '../../infrastructure/repositories/inMemory/inMemoryNotificationRepo.js';
import { InMemoryPlayerRepository } from '../../infrastructure/repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemorySocialRepository } from '../../infrastructure/repositories/inMemory/inMemorySocialRepo.js';
import { accountsBySanction, SANCTION_KEYS, sanctionFor } from '../../test/accountSanctions.js';
import { NotificationService } from './notificationService.js';
import { SocialService } from './socialService.js';

describe('notifications de suivi', () => {
  let players: InMemoryPlayerRepository;
  let social: SocialService;
  let notifications: NotificationService;
  let mathieu: Player;
  let test: Player;

  const player = (username: string) =>
    players.create({ username, email: `${username}@test.dev`, passwordHash: 'x', auth0Sub: null });

  beforeEach(async () => {
    players = new InMemoryPlayerRepository();
    const socialRepo = new InMemorySocialRepository(players, new InMemoryActivityRepository());
    const notificationRepo = new InMemoryNotificationRepository(players, socialRepo);
    social = new SocialService(socialRepo, players, notificationRepo);
    notifications = new NotificationService(notificationRepo);
    mathieu = await player('mathieu');
    test = await player('test');
  });

  it('prévient le joueur suivi, pas celui qui suit', async () => {
    await social.follow(mathieu.id, test.id);

    const inbox = await notifications.inbox(test.id);
    expect(inbox.unreadCount).toBe(1);
    expect(inbox.notifications).toEqual([
      expect.objectContaining({
        type: 'follow',
        read: false,
        followingBack: false,
        actor: expect.objectContaining({ id: mathieu.id, username: 'mathieu' }),
      }),
    ]);
    expect(inbox.notifications[0].actor).not.toHaveProperty('email');
    expect(await notifications.inbox(mathieu.id)).toEqual({ notifications: [], unreadCount: 0 });
  });

  it('un second clic sur Suivre ne renotifie pas', async () => {
    await social.follow(mathieu.id, test.id);
    const [first] = (await notifications.inbox(test.id)).notifications;
    await notifications.setRead(test.id, [first.id], true);

    await social.follow(mathieu.id, test.id);

    const inbox = await notifications.inbox(test.id);
    expect(inbox.notifications).toHaveLength(1);
    expect(inbox.unreadCount).toBe(0);
  });

  it('ne plus suivre retire la notification ; suivre à nouveau la ravive non lue', async () => {
    await social.follow(mathieu.id, test.id);
    const [first] = (await notifications.inbox(test.id)).notifications;
    await notifications.setRead(test.id, undefined, true);

    await social.unfollow(mathieu.id, test.id);
    expect((await notifications.inbox(test.id)).notifications).toEqual([]);

    await social.follow(mathieu.id, test.id);
    const inbox = await notifications.inbox(test.id);
    expect(inbox.unreadCount).toBe(1);
    expect(inbox.notifications[0].id).not.toBe(first.id);
  });

  it('indique si le destinataire suit déjà en retour, et le prévient à son tour', async () => {
    await social.follow(mathieu.id, test.id);
    await social.follow(test.id, mathieu.id); // « Suivre en retour »

    const [forTest] = (await notifications.inbox(test.id)).notifications;
    expect(forTest.followingBack).toBe(true);
    const [forMathieu] = (await notifications.inbox(mathieu.id)).notifications;
    expect(forMathieu).toMatchObject({ actor: { id: test.id }, followingBack: true });
  });

  it('la plus récente en premier, et le total des non lues dépasse la page', async () => {
    const autres = await Promise.all(['a', 'b', 'c'].map(player));
    for (const autre of autres) {
      await social.follow(autre.id, test.id);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }

    const inbox = await notifications.inbox(test.id, 2);
    expect(inbox.notifications.map((n) => n.actor.username)).toEqual(['c', 'b']);
    expect(inbox.unreadCount).toBe(3);
  });

  it('marque lu, non lu, et ignore les notifications des autres joueurs', async () => {
    await social.follow(mathieu.id, test.id);
    await social.follow(test.id, mathieu.id);
    const [forTest] = (await notifications.inbox(test.id)).notifications;
    const [forMathieu] = (await notifications.inbox(mathieu.id)).notifications;

    // test essaie de marquer la notification de mathieu : sans effet.
    expect(await notifications.setRead(test.id, [forMathieu.id], true)).toBe(1);
    expect((await notifications.inbox(mathieu.id)).unreadCount).toBe(1);

    expect(await notifications.setRead(test.id, [forTest.id], true)).toBe(0);
    expect(await notifications.setRead(test.id, [forTest.id], false)).toBe(1);
    expect(await notifications.setRead(test.id, undefined, true)).toBe(0);
  });

  it('masque les notifications d’un auteur banni ou suspendu, pastille comprise, sans les supprimer', async () => {
    const auteurs = await accountsBySanction((key) => player(`auteur_${key}`));
    for (const key of SANCTION_KEYS) await social.follow(auteurs[key].id, test.id);
    for (const key of SANCTION_KEYS) {
      const { status, suspendedUntil } = sanctionFor(key);
      players.setModerationStatus(auteurs[key].id, status, suspendedUntil);
    }

    const inbox = await notifications.inbox(test.id);
    expect(inbox.notifications.map((n) => n.actor.username)).toEqual(['auteur_echue']);
    expect(inbox.unreadCount).toBe(1);
    // Filtrées avant la limite : la page n'est pas vide.
    expect((await notifications.inbox(test.id, 1)).notifications).toHaveLength(1);
    // Lire la seule notification visible vide la pastille.
    expect(await notifications.setRead(test.id, [inbox.notifications[0].id], true)).toBe(0);

    // Sanction levée : la notification revient, toujours non lue.
    players.setModerationStatus(auteurs.banni.id, 'active');
    const lifted = await notifications.inbox(test.id);
    expect(lifted.notifications.map((n) => [n.actor.username, n.read])).toEqual(
      expect.arrayContaining([
        ['auteur_banni', false],
        ['auteur_echue', true],
      ]),
    );
    expect(lifted.notifications).toHaveLength(2);
    expect(lifted.unreadCount).toBe(1);
  });

  it('« Tout marquer comme lu » ne lit pas les notifications masquées d’un auteur sanctionné', async () => {
    const auteurs = await accountsBySanction((key) => player(`lu_${key}`));
    for (const key of SANCTION_KEYS) await social.follow(auteurs[key].id, test.id);
    // Page chargée avant la sanction : le client garde l'identifiant de chaque notification.
    const chargees = (await notifications.inbox(test.id)).notifications.map((n) => n.id);
    for (const key of SANCTION_KEYS) {
      const { status, suspendedUntil } = sanctionFor(key);
      players.setModerationStatus(auteurs[key].id, status, suspendedUntil);
    }

    expect(await notifications.setRead(test.id, undefined, true)).toBe(0);
    // Par identifiant non plus : une notification masquée garde son état.
    expect(await notifications.setRead(test.id, chargees, true)).toBe(0);

    // Sanctions levées : seules les notifications masquées reviennent non lues.
    for (const key of SANCTION_KEYS) players.setModerationStatus(auteurs[key].id, 'active');
    const levee = await notifications.inbox(test.id);
    expect(Object.fromEntries(levee.notifications.map((n) => [n.actor.username, n.read]))).toEqual({
      lu_banni: false,
      lu_demain: false,
      lu_echue: true,
      lu_sans_fin: false,
    });
    expect(levee.unreadCount).toBe(3);
  });

  it('borne le nombre de notifications renvoyées', async () => {
    await social.follow(mathieu.id, test.id);
    expect((await notifications.inbox(test.id, 0)).notifications).toHaveLength(1);
    expect((await notifications.inbox(test.id, 500)).notifications).toHaveLength(1);
  });
});
