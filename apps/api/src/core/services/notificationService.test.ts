import { beforeEach, describe, expect, it } from 'vitest';
import type { Player } from '../entities/player.js';
import { InMemoryActivityRepository } from '../../infrastructure/repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryNotificationRepository } from '../../infrastructure/repositories/inMemory/inMemoryNotificationRepo.js';
import { InMemoryPlayerRepository } from '../../infrastructure/repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemorySocialRepository } from '../../infrastructure/repositories/inMemory/inMemorySocialRepo.js';
import { accountsBySanction, SANCTION_KEYS, sanctionFor } from '../../test/accountSanctions.js';
import type { AchievementRepository } from '../ports/achievementRepository.js';
import type { GameNotification, PlayerNotification } from '../ports/notificationRepository.js';
import type { AchievementFacts } from './achievements.js';
import { MemoryDailyQuestRepository, newDailyQuest } from './dailyQuest.js';
import {
  NotificationService,
  notifyingQuestRepository,
  withCurrentTrophyNames,
} from './notificationService.js';
import { SocialService } from './socialService.js';

/** Pseudo de l'auteur d'un suivi ; `null` pour un événement de jeu, qui n'en a pas. */
const actorName = (n: PlayerNotification) => (n.type === 'follow' ? n.actor.username : null);

describe('notifications de suivi', () => {
  let players: InMemoryPlayerRepository;
  let social: SocialService;
  let notificationRepo: InMemoryNotificationRepository;
  let notifications: NotificationService;
  let mathieu: Player;
  let test: Player;

  const player = (username: string) =>
    players.create({ username, email: `${username}@test.dev`, passwordHash: 'x', auth0Sub: null });

  beforeEach(async () => {
    players = new InMemoryPlayerRepository();
    const socialRepo = new InMemorySocialRepository(players, new InMemoryActivityRepository());
    notificationRepo = new InMemoryNotificationRepository(players, socialRepo);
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
    expect(inbox.notifications[0]).not.toHaveProperty('actor.email');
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
    expect(forTest).toMatchObject({ type: 'follow', followingBack: true });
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
    expect(inbox.notifications.map((n) => n.type === 'follow' && n.actor.username)).toEqual(['c', 'b']);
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
    expect(inbox.notifications.map(actorName)).toEqual(['auteur_echue']);
    expect(inbox.unreadCount).toBe(1);
    // Filtrées avant la limite : la page n'est pas vide.
    expect((await notifications.inbox(test.id, 1)).notifications).toHaveLength(1);
    // Lire la seule notification visible vide la pastille.
    expect(await notifications.setRead(test.id, [inbox.notifications[0].id], true)).toBe(0);

    // Sanction levée : la notification revient, toujours non lue.
    players.setModerationStatus(auteurs.banni.id, 'active');
    const lifted = await notifications.inbox(test.id);
    expect(lifted.notifications.map((n) => [actorName(n), n.read])).toEqual(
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
    expect(Object.fromEntries(levee.notifications.map((n) => [actorName(n), n.read]))).toEqual({
      lu_banni: false,
      lu_demain: false,
      lu_echue: true,
      lu_sans_fin: false,
    });
    expect(levee.unreadCount).toBe(3);
  });

  it('un événement de jeu, sans auteur, n’est jamais masqué à côté d’un auteur banni', async () => {
    const banni = await player('auteur_banni');
    await social.follow(banni.id, test.id);
    await notificationRepo.addGameEvent(
      test.id,
      { type: 'raid_defeated', data: { raidId: 'raid-1', bossName: 'Bretagne', xp: 150 } },
      'raid-1',
    );
    players.setModerationStatus(banni.id, 'banned');

    const inbox = await notifications.inbox(test.id);
    expect(inbox.notifications.map((n) => [n.type, n.read])).toEqual([['raid_defeated', false]]);
    expect(inbox.unreadCount).toBe(1);

    // « Tout marquer comme lu » lit l'événement de jeu, pas le suivi masqué.
    expect(await notifications.setRead(test.id, undefined, true)).toBe(0);
    expect((await notifications.inbox(test.id)).notifications.map((n) => [n.type, n.read])).toEqual([
      ['raid_defeated', true],
    ]);

    // Sanction levée : le suivi revient non lu, l'événement de jeu reste lu.
    players.setModerationStatus(banni.id, 'active');
    const levee = await notifications.inbox(test.id);
    expect(levee.notifications.map((n) => [actorName(n), n.type, n.read])).toEqual(
      expect.arrayContaining([
        ['auteur_banni', 'follow', false],
        [null, 'raid_defeated', true],
      ]),
    );
    expect(levee.notifications).toHaveLength(2);
    expect(levee.unreadCount).toBe(1);
  });

  it('borne le nombre de notifications renvoyées', async () => {
    await social.follow(mathieu.id, test.id);
    expect((await notifications.inbox(test.id, 0)).notifications).toHaveLength(1);
    expect((await notifications.inbox(test.id, 500)).notifications).toHaveLength(1);
  });
});

describe('notifications de jeu', () => {
  let players: InMemoryPlayerRepository;
  let notificationRepo: InMemoryNotificationRepository;
  let facts: AchievementFacts;
  let notifications: NotificationService;
  let playerId: string;

  const achievementRepo = {
    readFacts: async () => structuredClone(facts),
  } as unknown as AchievementRepository;

  beforeEach(async () => {
    players = new InMemoryPlayerRepository();
    notificationRepo = new InMemoryNotificationRepository(
      players,
      new InMemorySocialRepository(players, new InMemoryActivityRepository()),
    );
    facts = { activityCount: 3, longestRunMeters: 0, questsCompleted: 0, hasAppliedRaidDamage: false };
    notifications = new NotificationService(notificationRepo, achievementRepo, () => undefined);
    playerId = (await players.create({
      username: 'mathieu', email: 'mathieu@test.dev', passwordHash: 'x', auth0Sub: null,
    })).id;
  });

  const questOf = (rewardXp: number) => ({
    ...newDailyQuest({ type: 'distance', meters: 3000 }, 3600, Date.now(), 'run'),
    rewardXp,
  });

  it('annonce un défi du jour réussi avec ses points et le trophée qu’il débloque', async () => {
    const memory = new MemoryDailyQuestRepository(async () => {
      facts.questsCompleted = 1;
    });
    const quests = notifyingQuestRepository(memory, notifications);
    const quest = questOf(120);
    await quests.start(playerId, quest);

    expect(await quests.finish(playerId, quest, 'completed', Date.now())).toBe(true);
    // Preuve renvoyée deux fois : le défi n'est ni recrédité ni renotifié.
    expect(await quests.finish(playerId, quest, 'completed', Date.now())).toBe(false);

    const inbox = await notifications.inbox(playerId);
    expect(inbox.unreadCount).toBe(1);
    expect(inbox.notifications).toEqual([
      expect.objectContaining({
        type: 'quest_completed',
        read: false,
        data: {
          questId: quest.id,
          xp: 120,
          trophies: [{ id: 'first-quest', name: 'Premier défi du jour' }],
        },
      }),
    ]);
  });

  it('ne notifie pas un défi du jour abandonné, ni de trophée déjà atteint', async () => {
    facts.questsCompleted = 5;
    const quests = notifyingQuestRepository(new MemoryDailyQuestRepository(), notifications);
    const abandoned = questOf(80);
    await quests.start(playerId, abandoned);
    await quests.finish(playerId, abandoned, 'abandoned', Date.now());
    expect((await notifications.inbox(playerId)).notifications).toEqual([]);

    const quest = questOf(80);
    await quests.start(playerId, quest);
    await quests.finish(playerId, quest, 'completed', Date.now());
    const [notification] = (await notifications.inbox(playerId)).notifications;
    expect(notification).toMatchObject({ type: 'quest_completed', data: { trophies: [] } });
  });

  it('signale une seule fois chaque trophée débloqué par une sortie', async () => {
    const { result, trophies } = await notifications.withUnlockedTrophies(playerId, async () => {
      facts.activityCount = 10;
      return 'sortie';
    });
    expect(result).toBe('sortie');
    expect(trophies).toEqual([{ id: 'ten-activities', name: 'Régulier' }]);

    await notifications.trophiesUnlocked(playerId, trophies);
    await notifications.trophiesUnlocked(playerId, trophies);
    const inbox = await notifications.inbox(playerId);
    expect(inbox.notifications).toEqual([
      expect.objectContaining({ type: 'achievement', data: { trophy: trophies[0] } }),
    ]);
  });

  it('une erreur de lecture des trophées ne bloque pas l’événement', async () => {
    const failing = new NotificationService(
      notificationRepo,
      { readFacts: async () => { throw new Error('base indisponible'); } } as unknown as AchievementRepository,
      () => undefined,
    );
    await expect(failing.withUnlockedTrophies(playerId, async () => 42))
      .resolves.toEqual({ result: 42, trophies: [] });
  });

  it('montre le nom actuel des trophées notifiés avant leur renommage', async () => {
    await notificationRepo.addGameEvent(
      playerId,
      { type: 'achievement', data: { trophy: { id: 'first-raid-hit', name: 'Au combat !' } } },
      'first-raid-hit',
    );
    await notificationRepo.addGameEvent(
      playerId,
      {
        type: 'quest_completed',
        data: {
          questId: 'defi-1',
          xp: 120,
          trophies: [
            { id: 'first-quest', name: 'Apprenti aventurier' },
            { id: 'trophee-retire', name: 'Ancien trophée' },
          ],
        },
      },
      'defi-1',
    );

    const inbox = await notifications.inbox(playerId);
    expect(inbox.notifications).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'achievement',
        data: { trophy: { id: 'first-raid-hit', name: 'Première contribution collective' } },
      }),
      expect.objectContaining({
        type: 'quest_completed',
        data: {
          questId: 'defi-1',
          xp: 120,
          trophies: [
            { id: 'first-quest', name: 'Premier défi du jour' },
            { id: 'trophee-retire', name: 'Ancien trophée' },
          ],
        },
      }),
    ]));
    expect(inbox.notifications).toHaveLength(2);
  });
});

describe('withCurrentTrophyNames', () => {
  const stored = { id: 'notification-1', createdAt: new Date('2026-12-01T08:00:00Z'), read: false };

  it('remplace chaque nom stocké par le nom du catalogue, ancien 20 km compris, sans modifier l’original', () => {
    const notification: PlayerNotification = {
      ...stored,
      type: 'quest_completed',
      data: {
        questId: 'defi-1',
        xp: 80,
        trophies: [
          { id: 'quests-10', name: 'Habitué des quêtes' },
          { id: 'first-run-20k', name: '20 kilomètres' },
          { id: 'trophee-retire', name: 'Ancien trophée' },
        ],
      },
    };
    const original = structuredClone(notification);

    expect(withCurrentTrophyNames(notification)).toEqual({
      ...stored,
      type: 'quest_completed',
      data: {
        questId: 'defi-1',
        xp: 80,
        trophies: [
          { id: 'quests-10', name: '10 défis du jour réussis' },
          { id: 'first-run-20k', name: '20 km' },
          { id: 'trophee-retire', name: 'Ancien trophée' },
        ],
      },
    });
    expect(notification).toEqual(original);
  });

  it('renomme le trophée d’une notification « Trophée débloqué »', () => {
    expect(withCurrentTrophyNames({
      ...stored,
      type: 'achievement',
      data: { trophy: { id: 'first-quest', name: 'Apprenti aventurier' } },
    })).toEqual({
      ...stored,
      type: 'achievement',
      data: { trophy: { id: 'first-quest', name: 'Premier défi du jour' } },
    });
  });

  it('rend telles quelles les notifications sans trophée et celles dont le contenu est incomplet', async () => {
    const victory: PlayerNotification = {
      ...stored,
      type: 'raid_defeated',
      data: { raidId: 'raid-1', bossName: 'Bretagne', xp: 150 },
    };
    expect(withCurrentTrophyNames(victory)).toBe(victory);

    // Contenu JSONB lu sans validation : une ligne ancienne ou abîmée n'interrompt pas la liste.
    for (const data of [{ questId: 'defi-1', xp: 80 }, null]) {
      const incomplete = { ...stored, type: 'quest_completed', data } as unknown as PlayerNotification;
      expect(withCurrentTrophyNames(incomplete)).toBe(incomplete);
    }
    for (const data of [{}, { trophy: 'x' }, { trophy: { id: 7, name: 'Ancien trophée' } }]) {
      const withoutTrophy = { ...stored, type: 'achievement', data } as unknown as PlayerNotification;
      expect(withCurrentTrophyNames(withoutTrophy)).toBe(withoutTrophy);
    }

    // Un élément qui n'est pas un objet avec un `id` chaîne reste tel quel, sans faire échouer
    // toute la boîte de réception : la liste et la pastille partent dans la même réponse.
    const players = new InMemoryPlayerRepository();
    const repo = new InMemoryNotificationRepository(
      players,
      new InMemorySocialRepository(players, new InMemoryActivityRepository()),
    );
    const damaged = {
      type: 'quest_completed',
      data: { questId: 'defi-2', xp: 80, trophies: [null, 42, 'x', {}] },
    } as unknown as GameNotification;
    await repo.addGameEvent('joueur-1', damaged, 'defi-2');

    await expect(new NotificationService(repo).inbox('joueur-1')).resolves.toEqual({
      notifications: [expect.objectContaining(damaged)],
      unreadCount: 1,
    });
  });

  it('renomme les trophées valides d’une liste qui contient aussi des éléments abîmés', () => {
    const mixed = {
      ...stored,
      type: 'quest_completed',
      data: {
        questId: 'defi-3',
        xp: 80,
        trophies: [null, { id: 'first-quest', name: 'Apprenti aventurier' }, 42],
      },
    } as unknown as PlayerNotification;

    expect(withCurrentTrophyNames(mixed)).toEqual({
      ...stored,
      type: 'quest_completed',
      data: {
        questId: 'defi-3',
        xp: 80,
        trophies: [null, { id: 'first-quest', name: 'Premier défi du jour' }, 42],
      },
    });
  });
});
