import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Player } from '../../../core/entities/player.js';
import type { NewPrivateMessage, PrivateMessage } from '../../../core/ports/privateMessageRepository.js';
import { PgPlayerRepository } from './pgPlayerRepo.js';
import { PgPrivateMessageRepository } from './pgPrivateMessageRepo.js';
import { PgSocialRepository } from './pgSocialRepo.js';

/**
 * Réponses, modifications et suppressions des messages 1 à 1 sur une vraie base PostGIS
 * (database/init.sql puis les migrations) : verrou de la paire, heure de Node pour le délai,
 * contraintes de `private_messages`, non-lus et boîte de réception. Sans TEST_DATABASE_URL,
 * la suite est ignorée ; jamais une base partagée ou de production.
 */
const url = process.env.TEST_DATABASE_URL;

const MINUTE = 60 * 1000;
const EMOJI = String.fromCodePoint(0x1f3c3);
/** Suivis de la paire verrouillés par une autre transaction, comme le fait le dépôt. */
const LOCK_FOLLOWS =
  'SELECT 1 FROM follows WHERE follower_id IN ($1, $2) AND followed_id IN ($1, $2) FOR UPDATE';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!url)('messages 1 à 1 en PostgreSQL : réponses, modifications et suppressions', () => {
  let pool: pg.Pool;
  let messages: PgPrivateMessageRepository;
  let players: PgPlayerRepository;
  let social: PgSocialRepository;
  const tag = randomUUID().slice(0, 8);
  const emails = `%.${tag}@messages.test`;
  let counter = 0;

  beforeAll(() => {
    pool = new pg.Pool({ connectionString: url, max: 5 });
    messages = new PgPrivateMessageRepository(pool);
    players = new PgPlayerRepository(pool);
    social = new PgSocialRepository(pool);
  });

  afterAll(async () => {
    await pool.query('DELETE FROM players WHERE email LIKE $1', [emails]);
    await pool.end();
  });

  async function newPlayer(name: string): Promise<Player> {
    counter += 1;
    return players.create({
      email: `${name}${counter}.${tag}@messages.test`,
      username: `${name}${counter}_${tag}`,
      passwordHash: 'x',
      auth0Sub: null,
    });
  }

  /** Deux amis réciproques. */
  async function pair(): Promise<[Player, Player]> {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');
    await social.follow(alice.id, bob.id);
    await social.follow(bob.id, alice.id);
    return [alice, bob];
  }

  function submission(from: Player, to: Player, text: string, replyToId?: string): NewPrivateMessage {
    return { senderId: from.id, recipientId: to.id, clientMessageId: randomUUID(), text, replyToId };
  }

  async function send(from: Player, to: Player, text: string, replyToId?: string): Promise<PrivateMessage> {
    const sent = await messages.send(submission(from, to, text, replyToId));
    if (typeof sent === 'string') throw new Error(`Message « ${text} » non envoyé : ${sent}`);
    return sent;
  }

  const edit = (player: Player, peer: Player, messageId: string, text: string, now = new Date()) =>
    messages.edit({ playerId: player.id, peerId: peer.id, messageId, text, now });

  const remove = (player: Player, peer: Player, messageId: string) =>
    messages.remove({ playerId: player.id, peerId: peer.id, messageId, now: new Date() });

  async function seenBy(reader: Player, peer: Player, messageId: string) {
    return (await messages.list(reader.id, peer.id, undefined, 50))?.find(({ id }) => id === messageId);
  }

  async function storedRow(messageId: string) {
    const { rows } = await pool.query<{
      body: string | null;
      reply_to_id: string | null;
      edited: boolean;
      deleted: boolean;
    }>(
      `SELECT body, reply_to_id, edited_at IS NOT NULL AS edited, deleted_at IS NOT NULL AS deleted
         FROM private_messages WHERE id = $1`,
      [messageId],
    );
    return rows[0];
  }

  it('répond à un message de la conversation, avec un extrait de 160 caractères, et refuse toute autre cible', async () => {
    const [alice, bob] = await pair();
    const [, carol] = await pair();
    await social.follow(alice.id, carol.id);
    await social.follow(carol.id, alice.id);
    const question = await send(bob, alice, EMOJI.repeat(170));
    const elsewhere = await send(carol, alice, 'Autre conversation');
    const removed = await send(alice, bob, 'Supprimé');
    expect(await remove(alice, bob, removed.id)).toBe('deleted');

    const answer = await send(alice, bob, 'Réponse', question.id);
    expect(answer).toEqual({
      id: expect.any(String),
      senderId: alice.id,
      text: 'Réponse',
      createdAt: expect.any(Date),
      editedAt: null,
      deleted: false,
      replyTo: { id: question.id, senderId: bob.id, text: EMOJI.repeat(160), deleted: false },
    });
    expect(await seenBy(bob, alice, answer.id)).toEqual(answer);
    // L'aperçu de la boîte porte les mêmes champs.
    const inbox = await messages.inbox(bob.id, undefined, 10);
    expect(inbox.find(({ conversation }) => conversation.peer.id === alice.id)?.conversation.lastMessage).toEqual(
      answer,
    );

    for (const replyToId of [randomUUID(), 'pas-un-uuid', elsewhere.id, removed.id]) {
      expect(await messages.send(submission(alice, bob, 'Non', replyToId))).toBe('reply-unavailable');
    }
    // Sans suivi réciproque, le refus de la conversation passe avant celui de la cible.
    const stranger = await newPlayer('eve');
    expect(await messages.send(submission(stranger, bob, 'Non', question.id))).toBe('forbidden');
  });

  it('dédoublonne un réessai avec la même cible, 409 pour une autre ou après une suppression', async () => {
    const [alice, bob] = await pair();
    const question = await send(bob, alice, 'Qui vient ?');
    const other = await send(bob, alice, 'Et à quelle heure ?');
    const retry = submission(alice, bob, 'Moi', question.id);

    const [first, second] = await Promise.all([messages.send(retry), messages.send(retry)]);
    if (typeof first === 'string') throw new Error(first);
    expect(second).toEqual(first);
    expect(await messages.send({ ...retry, replyToId: other.id })).toBe('conflict');
    expect(await messages.send({ ...retry, replyToId: undefined })).toBe('conflict');
    // Le message cité supprimé depuis : le réessai rend quand même le message enregistré.
    expect(await remove(bob, alice, question.id)).toBe('deleted');
    expect(await messages.send(retry)).toEqual({
      ...first,
      replyTo: { id: question.id, senderId: bob.id, text: null, deleted: true },
    });
    // La réponse elle-même supprimée : son réessai n'est plus le même message.
    expect(await remove(alice, bob, first.id)).toBe('deleted');
    expect(await messages.send(retry)).toBe('conflict');
  });

  it('modifie sous le verrou de la paire avec l’heure de Node, pendant 15 minutes, ses seuls messages', async () => {
    const [alice, bob] = await pair();
    const mine = await send(alice, bob, 'Rendez-vous à 9 h');
    const theirs = await send(bob, alice, 'D’accord');
    const at = new Date(mine.createdAt.getTime() + 14 * MINUTE);

    const holder = await pool.connect();
    let edited: Awaited<ReturnType<typeof edit>>;
    try {
      await holder.query('BEGIN');
      await holder.query(LOCK_FOLLOWS, [alice.id, bob.id]);
      const pending = edit(alice, bob, mine.id, 'Rendez-vous à 10 h', at);
      await wait(150);
      expect((await storedRow(mine.id))?.body).toBe('Rendez-vous à 9 h');
      await holder.query('COMMIT');
      edited = await pending;
    } finally {
      holder.release();
    }
    expect(edited).toEqual({ ...mine, text: 'Rendez-vous à 10 h', editedAt: at });
    const page = await messages.list(bob.id, alice.id, undefined, 50);
    // Le dépôt rend la page du plus récent au plus ancien : le message garde sa place.
    expect(page?.map(({ id }) => id)).toEqual([theirs.id, mine.id]);
    expect(page?.[1]).toMatchObject({ text: 'Rendez-vous à 10 h', editedAt: at });

    const later = new Date(mine.createdAt.getTime() + 60 * MINUTE);
    expect(await edit(alice, bob, mine.id, 'Rendez-vous à 10 h', later)).toEqual(edited);
    expect(await edit(alice, bob, mine.id, 'Rendez-vous à 11 h', later)).toBe('edit-window-closed');
    const limit = new Date(mine.createdAt.getTime() + 15 * MINUTE);
    expect(await edit(alice, bob, mine.id, 'Rendez-vous à 11 h', limit)).toBe('edit-window-closed');

    // Message de l'autre, d'une autre conversation ou inconnu : introuvable.
    const [carol, dan] = await pair();
    const foreign = await send(carol, dan, 'Ailleurs');
    for (const messageId of [theirs.id, foreign.id, randomUUID(), 'pas-un-uuid']) {
      expect(await edit(alice, bob, messageId, 'Piraté')).toBe('message-not-found');
      expect(await remove(alice, bob, messageId)).toBe('message-not-found');
    }
    // Sans suivi réciproque : la conversation est refusée, messages conservés.
    await social.unfollow(bob.id, alice.id);
    expect(await edit(alice, bob, mine.id, 'Piraté', at)).toBe('forbidden');
    expect(await remove(alice, bob, mine.id)).toBe('forbidden');
    expect((await storedRow(mine.id))?.body).toBe('Rendez-vous à 10 h');
  });

  it('supprime pour les deux, sans trace et de façon idempotente : texte et cible effacés, non-lus recalculés', async () => {
    const [alice, bob] = await pair();
    const question = await send(bob, alice, 'Qui vient ?');
    const answer = await send(alice, bob, 'Moi', question.id);
    const last = await send(alice, bob, 'À tout à l’heure');
    expect(await edit(alice, bob, answer.id, 'Moi, à 9 h')).toMatchObject({ editedAt: expect.any(Date) });
    expect(await messages.countUnread(bob.id)).toBe(2);

    expect(await remove(alice, bob, answer.id)).toBe('deleted');
    expect(await remove(alice, bob, answer.id)).toBe('deleted');
    expect(await storedRow(answer.id)).toEqual({ body: null, reply_to_id: null, edited: true, deleted: true });
    // Comme sur Instagram, le message disparaît de l'historique des deux joueurs.
    expect(await seenBy(bob, alice, answer.id)).toBeUndefined();
    expect(await seenBy(alice, bob, answer.id)).toBeUndefined();
    expect(await edit(alice, bob, answer.id, 'Finalement non')).toBe('message-deleted');
    // Un message supprimé non lu ne compte plus, ni au total ni dans la boîte.
    expect(await messages.countUnread(bob.id)).toBe(1);
    expect(await remove(alice, bob, last.id)).toBe('deleted');
    expect(await messages.countUnread(bob.id)).toBe(0);
    const entry = (await messages.inbox(bob.id, undefined, 10)).find(
      ({ conversation }) => conversation.peer.id === alice.id,
    );
    expect(entry?.conversation.unreadCount).toBe(0);
    // La boîte reprend le dernier message restant.
    expect(entry?.conversation.lastMessage).toMatchObject({ id: question.id, text: 'Qui vient ?', deleted: false });
    // « Messages précédents » depuis un repère supprimé depuis son chargement.
    expect((await messages.list(bob.id, alice.id, last.id, 50))?.map(({ id }) => id)).toEqual([question.id]);

    // On ne répond plus à un message supprimé.
    expect(await messages.send(submission(bob, alice, 'Super', last.id))).toBe('reply-unavailable');

    // Tout supprimé : la conversation sort de la boîte des deux joueurs.
    expect(await remove(bob, alice, question.id)).toBe('deleted');
    for (const [reader, peer] of [[alice, bob], [bob, alice]]) {
      const listed = await messages.inbox(reader.id, undefined, 10);
      expect(listed.some(({ conversation }) => conversation.peer.id === peer.id)).toBe(false);
      expect(await messages.list(reader.id, peer.id, undefined, 50)).toEqual([]);
    }
  });

  it('refuse un état incohérent par les contraintes de private_messages', async () => {
    const [alice, bob] = await pair();
    const message = await send(alice, bob, 'Bonjour');
    const reject = (sql: string) => expect(pool.query(sql, [message.id])).rejects.toMatchObject({ code: '23514' });

    await reject('UPDATE private_messages SET deleted_at = now() WHERE id = $1');
    await reject('UPDATE private_messages SET body = NULL WHERE id = $1');
    await reject('UPDATE private_messages SET reply_to_id = id WHERE id = $1');
    await reject(`UPDATE private_messages SET body = '   ' WHERE id = $1`);
    await reject(`UPDATE private_messages SET body = NULL, deleted_at = now(), reply_to_id = id WHERE id = $1`);
  });

  it('une réponse garde sa ligne, sans cible, quand le message cité disparaît avec le compte de son auteur', async () => {
    const [alice, bob] = await pair();
    const question = await send(bob, alice, 'Qui vient ?');
    const answer = await send(alice, bob, 'Moi', question.id);

    await pool.query('DELETE FROM players WHERE id = $1', [bob.id]);
    expect(await storedRow(answer.id)).toMatchObject({ body: 'Moi', reply_to_id: null });
  });
});
