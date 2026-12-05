import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Player } from '../../../core/entities/player.js';
import type { PlayerNotification } from '../../../core/ports/notificationRepository.js';
import {
  accountsBySanction,
  HIDDEN_SANCTIONS,
  SANCTION_KEYS,
  sanctionFor,
  type SanctionKey,
} from '../../../test/accountSanctions.js';
import { PgActivityRepository } from './pgActivityRepo.js';
import { PgAvatarRepository } from './pgAvatarRepo.js';
import { PgNotificationRepository } from './pgNotificationRepo.js';
import { PgPlayerRepository } from './pgPlayerRepo.js';
import { PgPrivateMessageRepository } from './pgPrivateMessageRepo.js';
import { PgSocialRepository } from './pgSocialRepo.js';

/**
 * Comptes sanctionnés par la modération, sur une vraie base PostGIS (schéma database/init.sql) :
 * chaque requête qui montre un joueur à un autre reproduit `activeAccountRestriction`.
 * Même mise en place que pgRepositories.integration.test.ts : depuis la racine,
 * `npm run check -- --recette` crée une base jetable ; sans TEST_DATABASE_URL, la suite est ignorée.
 */
const url = process.env.TEST_DATABASE_URL;

/** Coin isolé de l'océan Austral, loin des points des autres suites. */
const ICI: [number, number] = [-125, -55];
const WEEK_FROM = new Date(Date.UTC(2026, 10, 16));
const WEEK_TO = new Date(Date.UTC(2026, 10, 23));
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe.skipIf(!url)('comptes sanctionnés masqués des autres joueurs (PostgreSQL)', () => {
  let pool: pg.Pool;
  let players: PgPlayerRepository;
  let activities: PgActivityRepository;
  let social: PgSocialRepository;
  let notifications: PgNotificationRepository;
  let messages: PgPrivateMessageRepository;
  let avatars: PgAvatarRepository;
  const tag = randomUUID().slice(0, 8);

  beforeAll(() => {
    pool = new pg.Pool({ connectionString: url });
    players = new PgPlayerRepository(pool);
    activities = new PgActivityRepository(pool);
    social = new PgSocialRepository(pool);
    notifications = new PgNotificationRepository(pool);
    messages = new PgPrivateMessageRepository(pool);
    avatars = new PgAvatarRepository(pool);
  });

  afterAll(async () => {
    // Suivis, sorties, notifications et messages partent en cascade avec les joueurs.
    await pool.query(`DELETE FROM players WHERE email LIKE $1`, [`%.${tag}@sanction.test`]);
    await pool.end();
  });

  /** Joueur nommé `prefixe_tag_suffixe` : le tag isole ce lancement des autres données de la base. */
  const create = (prefix: string, suffix: string) =>
    players.create({
      email: `${prefix}_${suffix}.${tag}@sanction.test`,
      username: `${prefix}_${tag}_${suffix}`,
      passwordHash: 'x',
      auth0Sub: null,
    });

  /** Un joueur par état de modération. */
  const accounts = (prefix: string) => accountsBySanction((key) => create(prefix, key));

  /** Pose les sanctions en base, après les liens : rien n'est supprimé. */
  const sanction = async (accounts: Record<SanctionKey, Player>) => {
    for (const key of SANCTION_KEYS) {
      const { status, suspendedUntil } = sanctionFor(key);
      await pool.query(
        'UPDATE players SET account_status = $2, suspended_until = $3 WHERE id = $1',
        [accounts[key].id, status, suspendedUntil],
      );
    }
  };

  /** Lève les sanctions : chaque compte redevient actif, sans date de fin. */
  const lift = (accounts: Record<SanctionKey, Player>) =>
    pool.query(
      `UPDATE players SET account_status = 'active', suspended_until = NULL WHERE id = ANY($1::uuid[])`,
      [SANCTION_KEYS.map((key) => accounts[key].id)],
    );

  const ids = (list: { id: string }[]) => list.map((player) => player.id);

  /** Auteur d'un suivi ; `null` pour un événement de jeu, qui n'en a pas. */
  const actorId = (n: PlayerNotification) => (n.type === 'follow' ? n.actor.id : null);

  const sortie =(playerId: string, day: number, km: number, from?: [number, number]) =>
    activities.create({
      id: randomUUID(),
      playerId,
      activityType: 'run',
      startedAt: new Date(Date.UTC(2026, 10, day, 8)),
      endedAt: new Date(Date.UTC(2026, 10, day, 9)),
      durationSeconds: 3600,
      distanceMeters: km * 1000,
      elevationGainMeters: 0,
      coordinates: from ? [from, [from[0] + 0.01, from[1]]] : [],
      privacyRadiusMeters: 200,
      createdAt: new Date(),
    });

  it('recherche et amis : écarte les comptes sanctionnés avant la limite, sans filtrer findById', async () => {
    const moi = await create('vue', 'moi');
    const comptes = await accounts('vue');
    for (const key of SANCTION_KEYS) await social.follow(moi.id, comptes[key].id);
    await sanction(comptes);

    // « banni » et « demain » passent avant « echue » : filtrés après la limite, la page serait vide.
    expect(ids(await social.searchPlayers(`vue_${tag}_`, moi.id, 1))).toEqual([comptes.echue.id]);
    // Sans limite : « sans_fin », trié après « echue », est lui aussi écarté.
    expect(ids(await social.searchPlayers(`vue_${tag}_`, moi.id, 10))).toEqual([comptes.echue.id]);
    expect(ids(await social.listFollowing(moi.id))).toEqual([comptes.echue.id]);
    // authenticate lit le joueur sanctionné pour lui répondre ACCOUNT_BANNED ou ACCOUNT_SUSPENDED.
    expect(await players.findById(comptes.banni.id)).toMatchObject({ accountStatus: 'banned' });
  });

  it('fil et classement : un compte suivi puis sanctionné disparaît avant la limite', async () => {
    const moi = await create('fil', 'moi');
    const comptes = await accounts('fil');
    for (const key of SANCTION_KEYS) await social.follow(moi.id, comptes[key].id);
    await sortie(comptes.echue.id, 16, 5);
    // Les comptes sanctionnés ont les sorties les plus récentes et les plus longues.
    for (const key of HIDDEN_SANCTIONS) await sortie(comptes[key].id, 18, 20);
    await sanction(comptes);

    const feed = await social.friendsActivities(moi.id, [], 1);
    expect(feed.map((activity) => activity.player.id)).toEqual([comptes.echue.id]);
    const rows = await social.friendsDistanceBetween(moi.id, [], WEEK_FROM, WEEK_TO);
    expect(ids(rows.map((row) => row.player)).sort()).toEqual([moi.id, comptes.echue.id].sort());
  });

  it('suggestions : ni abonné, ni voisin, ni cible, ni intermédiaire « Suivi par » sanctionné', async () => {
    const moi = await create('sug', 'moi');
    const ami = await create('sug', 'ami');
    const cible = await create('sug', 'cible');
    const fans = await accounts('sgfan');
    const voisins = await accounts('sgvois');
    const cibles = await accounts('sgcib');
    const liens = await accounts('sglien');
    await social.follow(moi.id, ami.id);
    await social.follow(ami.id, moi.id);
    await sortie(moi.id, 1, 5, ICI);
    for (const key of SANCTION_KEYS) {
      await social.follow(fans[key].id, moi.id);
      await sortie(voisins[key].id, 2, 5, ICI);
      await social.follow(ami.id, cibles[key].id);
      await social.follow(moi.id, liens[key].id);
      await social.follow(liens[key].id, moi.id);
      await social.follow(liens[key].id, cible.id);
    }
    for (const group of [fans, voisins, cibles, liens]) await sanction(group);

    expect(ids(await social.followersNotFollowedBack(moi.id, [moi.id], 10))).toEqual([fans.echue.id]);
    const near = await social.playersActiveNear({ longitude: ICI[0], latitude: ICI[1] }, 10_000, [moi.id], 10);
    expect(near.map((entry) => entry.player.id)).toEqual([voisins.echue.id]);
    const viaFriends = await social.followedByMutualFriends(moi.id, [moi.id], 10);
    expect(viaFriends.map((entry) => [entry.player.id, entry.mutualCount, entry.viaUsername])).toEqual([
      [cibles.echue.id, 1, `sug_${tag}_ami`],
      // Suivie par les quatre liens : seul le lien à la suspension échue compte et la présente.
      [cible.id, 1, `sglien_${tag}_echue`],
    ]);
  });

  it('compteurs du profil : abonnés et abonnements sanctionnés retranchés', async () => {
    const lecteur = await create('cpt', 'lecteur');
    const cible = await create('cpt', 'cible');
    const proches = await accounts('cpt');
    for (const key of SANCTION_KEYS) {
      await social.follow(proches[key].id, cible.id);
      await social.follow(cible.id, proches[key].id);
    }
    await sanction(proches);

    expect(await social.profileDetails(lecteur.id, cible.id, WEEK_FROM, WEEK_TO)).toMatchObject({
      followerCount: 1,
      followingCount: 1,
    });
  });

  it('notifications : liste et pastille ignorent un auteur sanctionné, avant la limite', async () => {
    const moi = await create('ntf', 'moi');
    const auteurs = await accounts('ntf');
    for (const key of SANCTION_KEYS) {
      await social.follow(auteurs[key].id, moi.id);
      await notifications.upsertFollow(moi.id, auteurs[key].id);
    }
    await sanction(auteurs);

    // La plus récente (« sans_fin ») est masquée : filtrée après la limite, la page serait vide.
    expect((await notifications.list(moi.id, 1)).map(actorId)).toEqual([auteurs.echue.id]);
    // Sans limite : « banni » et « demain », plus anciennes que « echue », sont elles aussi masquées.
    expect((await notifications.list(moi.id, 10)).map(actorId)).toEqual([auteurs.echue.id]);
    expect(await notifications.unreadCount(moi.id)).toBe(1);
  });

  it('notifications : « Tout marquer comme lu » ne lit pas celles d’un auteur sanctionné', async () => {
    const moi = await create('ntflu', 'moi');
    const auteurs = await accounts('ntflu');
    for (const key of SANCTION_KEYS) {
      await social.follow(auteurs[key].id, moi.id);
      await notifications.upsertFollow(moi.id, auteurs[key].id);
    }
    // Page chargée avant la sanction : le client garde l'identifiant de chaque notification.
    const chargees = (await notifications.list(moi.id, 10)).map((n) => n.id);
    await sanction(auteurs);

    await notifications.setRead(moi.id, undefined, true);
    // Par identifiant non plus : une notification masquée garde son état.
    await notifications.setRead(moi.id, chargees, true);
    expect(await notifications.unreadCount(moi.id)).toBe(0);

    await lift(auteurs);
    const levee = await notifications.list(moi.id, 10);
    expect(Object.fromEntries(levee.map((n) => [actorId(n), n.read]))).toEqual({
      [auteurs.banni.id]: false,
      [auteurs.demain.id]: false,
      [auteurs.echue.id]: true,
      [auteurs.sans_fin.id]: false,
    });
    expect(await notifications.unreadCount(moi.id)).toBe(3);
  });

  it('notifications : un événement de jeu, sans auteur, n’est jamais masqué', async () => {
    const moi = await create('ntfjeu', 'moi');
    const banni = await create('ntfjeu', 'banni');
    await social.follow(banni.id, moi.id);
    await notifications.upsertFollow(moi.id, banni.id);
    const raidId = randomUUID();
    await notifications.addGameEvent(
      moi.id,
      { type: 'raid_defeated', data: { raidId, bossName: 'Bretagne', xp: 150 } },
      raidId,
    );
    const setStatus = (status: 'active' | 'banned') =>
      pool.query('UPDATE players SET account_status = $2, suspended_until = NULL WHERE id = $1', [banni.id, status]);
    const inbox = async () =>
      (await notifications.list(moi.id, 10)).map((n) => [actorId(n), n.type, n.read]);

    await setStatus('banned');
    expect(await inbox()).toEqual([[null, 'raid_defeated', false]]);
    expect(await notifications.unreadCount(moi.id)).toBe(1);

    // « Tout marquer comme lu » lit l'événement de jeu, pas le suivi masqué.
    await notifications.setRead(moi.id, undefined, true);
    expect(await inbox()).toEqual([[null, 'raid_defeated', true]]);
    expect(await notifications.unreadCount(moi.id)).toBe(0);

    // Sanction levée : le suivi, plus ancien, revient non lu ; l'événement de jeu reste lu.
    await setStatus('active');
    expect(await inbox()).toEqual([
      [null, 'raid_defeated', true],
      [banni.id, 'follow', false],
    ]);
    expect(await notifications.unreadCount(moi.id)).toBe(1);
  });

  it('messagerie : boîte et pastille masquent un pair sanctionné, sans casser une page commencée', async () => {
    const moi = await create('msg', 'moi');
    const pairs = await accounts('msg');
    for (const key of SANCTION_KEYS) {
      await social.follow(moi.id, pairs[key].id);
      await social.follow(pairs[key].id, moi.id);
    }
    const write = (from: Player, text: string) =>
      messages.send({ senderId: from.id, recipientId: moi.id, clientMessageId: randomUUID(), text });
    // « echue » écrit en premier : sa conversation est la plus ancienne.
    await write(pairs.echue, 'Premier message');
    for (const key of HIDDEN_SANCTIONS) await write(pairs[key], `Message de ${key}`);
    const [firstPage] = await messages.inbox(moi.id, undefined, 1);
    expect(firstPage.conversation.peer.id).toBe(pairs.sans_fin.id);
    await sanction(pairs);

    expect((await messages.inbox(moi.id, undefined, 10)).map(({ conversation }) => [conversation.peer.id, conversation.unreadCount])).toEqual([
      [pairs.echue.id, 1],
    ]);
    expect(await messages.countUnread(moi.id)).toBe(1);
    // Repère pris avant la sanction, dans la conversation désormais masquée : la suite reste lisible.
    const nextPage = () => messages.inbox(moi.id, firstPage.position, 10);
    const afterSanction = await nextPage();
    expect(afterSanction.map(({ conversation }) => conversation.peer.id)).toEqual([pairs.echue.id]);

    await pool.query('DELETE FROM players WHERE id = $1', [pairs.sans_fin.id]);
    expect(await nextPage()).toEqual(afterSanction);
  });

  it('photo de profil : introuvable pour un compte sanctionné, servie après une suspension échue', async () => {
    const comptes = await accounts('photo');
    for (const key of SANCTION_KEYS) await avatars.save(comptes[key].id, { bytes: PNG_1PX, mime: 'image/png' });
    await sanction(comptes);

    for (const key of HIDDEN_SANCTIONS) expect(await avatars.find(comptes[key].id), key).toBeNull();
    expect((await avatars.find(comptes.echue.id))?.bytes.equals(PNG_1PX)).toBe(true);
  });

  it('réactivation : le compte revient avec ses suivis, sa notification et ses messages', async () => {
    const moi = await create('rea', 'moi');
    const pair = await create('rea', 'pair');
    await social.follow(moi.id, pair.id);
    await social.follow(pair.id, moi.id);
    await notifications.upsertFollow(moi.id, pair.id);
    await messages.send({ senderId: pair.id, recipientId: moi.id, clientMessageId: randomUUID(), text: 'À bientôt' });
    const setStatus = (status: 'active' | 'banned') =>
      pool.query('UPDATE players SET account_status = $2, suspended_until = NULL WHERE id = $1', [pair.id, status]);

    await setStatus('banned');
    expect(await social.listFollowing(moi.id)).toEqual([]);
    expect(await notifications.unreadCount(moi.id)).toBe(0);
    expect(await messages.countUnread(moi.id)).toBe(0);

    await setStatus('active');
    expect(ids(await social.listFollowing(moi.id))).toEqual([pair.id]);
    expect((await notifications.list(moi.id, 10)).map((n) => [actorId(n), n.read])).toEqual([[pair.id, false]]);
    expect(await messages.countUnread(moi.id)).toBe(1);
    expect((await messages.inbox(moi.id, undefined, 10)).map(({ conversation }) => conversation.peer.id)).toEqual([pair.id]);
  });
});
