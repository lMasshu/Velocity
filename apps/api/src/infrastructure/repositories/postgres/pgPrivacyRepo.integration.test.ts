import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { PgPrivacyRepository } from './pgPrivacyRepo.js';
import { PgPrivacyErasure } from './pgPrivacyErasure.js';
import { PgTeamRepository } from './pgTeamRepo.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('demandes RGPD PostgreSQL', () => {
  it('exige confirmation et habilitation puis efface le compte en préservant le message du correspondant', async () => {
    const pool = new pg.Pool({ connectionString: url });
    const repository = new PgPrivacyRepository(pool);
    const [playerId, officerId, otherId] = [randomUUID(), randomUUID(), randomUUID()];
    const receipt = vi.fn<(email: string, id: string) => Promise<void>>().mockResolvedValue(undefined);
    const journal = { record: vi.fn().mockResolvedValue(undefined) };
    const erasure = new PgPrivacyErasure(pool, new PgTeamRepository(pool), journal, receipt);
    let requestId: string | undefined;
    const groupIds: string[] = [];
    try {
      for (const id of [playerId, officerId, otherId]) {
        await pool.query(
          `INSERT INTO players (id, username, email, password_hash, role)
           VALUES ($1, $1::uuid::text, $2, 'scrypt$test', $3)`,
          [id, `${id}@example.test`, id === officerId ? 'admin' : 'player'],
        );
      }
      await pool.query('INSERT INTO privacy_officers (player_id) VALUES ($1)', [officerId]);
      // Le correspondant répond au message du joueur : sa réponse doit survivre, sans cible.
      await pool.query(
        `WITH erased AS (
           INSERT INTO private_messages (sender_id, recipient_id, client_message_id, body)
           VALUES ($1, $2, gen_random_uuid(), 'Message à effacer')
           RETURNING id
         )
         INSERT INTO private_messages (sender_id, recipient_id, client_message_id, body, reply_to_id)
         SELECT $2, $1, gen_random_uuid(), 'Message du correspondant', id FROM erased`,
        [playerId, otherId],
      );
      // Parcours publié par le joueur (#203) et retrait d'un autre de ses parcours, au journal.
      const { rows: [published] } = await pool.query<{ id: string }>(
        `INSERT INTO library_routes (activity_type, name, track, start_point, end_point, is_loop,
           founder_id, publisher_id, published_at)
         VALUES ('run', 'Parcours à effacer', ST_GeomFromText('LINESTRING(4.83 45.75, 4.85 45.75)', 4326),
           ST_GeogFromText('POINT(4.83 45.75)'), ST_GeogFromText('POINT(4.85 45.75)'), false, $1, $1, now())
         RETURNING id`,
        [playerId],
      );
      await pool.query(
        `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
         VALUES ($1, 'route.removed', 'route', gen_random_uuid(), $2::jsonb)`,
        [officerId, JSON.stringify({ name: 'Nom retiré', publisherId: playerId })],
      );
      // Discussions de groupe : l'une dont il est le dernier membre, où un ancien membre a
      // écrit ; l'autre partagée avec le correspondant.
      const groupOf = async (name: string, memberIds: string[]): Promise<string> => {
        const { rows: [group] } = await pool.query<{ id: string }>(
          'INSERT INTO group_chats (name, created_by, client_group_id) VALUES ($1, $2, gen_random_uuid()) RETURNING id',
          [name, playerId],
        );
        groupIds.push(group.id);
        await pool.query(
          `WITH created AS (
             INSERT INTO group_chat_messages (group_id, sender_id, type, body)
             VALUES ($1, $2, 'created', $3) RETURNING position
           )
           INSERT INTO group_chat_members (group_id, player_id, joined_position, last_read_position)
           SELECT $1, member.id, created.position, created.position
             FROM created CROSS JOIN unnest($4::uuid[]) AS member(id)`,
          [group.id, playerId, name, memberIds],
        );
        return group.id;
      };
      const lonelyGroup = await groupOf('Groupe à effacer', [playerId]);
      await pool.query(
        `INSERT INTO group_chat_messages (group_id, sender_id, type, body, client_message_id)
         VALUES ($1, $2, 'text', 'Message d’un ancien membre', gen_random_uuid())`,
        [lonelyGroup, otherId],
      );
      const sharedGroup = await groupOf('Groupe partagé', [playerId, otherId]);
      // Même chose dans le groupe partagé : le correspondant répond à un message du joueur.
      await pool.query(
        `WITH erased AS (
           INSERT INTO group_chat_messages (group_id, sender_id, type, body, client_message_id)
           VALUES ($1, $2, 'text', 'Message de groupe à effacer', gen_random_uuid())
           RETURNING id
         )
         INSERT INTO group_chat_messages (group_id, sender_id, type, body, client_message_id, reply_to_id)
         SELECT $1, $3, 'text', 'Réponse du correspondant', gen_random_uuid(), id FROM erased`,
        [sharedGroup, playerId, otherId],
      );
      await repository.submit(playerId, 'erasure', '', 'test-hash');
      requestId = (await repository.listMine(playerId))[0].id;
      expect(await repository.respond(officerId, requestId, 'erasing', 'Approbation', null)).toBe('unavailable');
      expect(await repository.confirm(otherId, 'test-hash')).toBe(false);
      expect(await repository.confirm(playerId, 'test-hash')).toBe(true);
      expect(await repository.respond(otherId, requestId, 'erasing', 'Approbation', null)).toBe('forbidden');
      expect(await repository.respond(officerId, requestId, 'erasing', 'Approbation', null)).toBe('saved');
      expect(await repository.respond(officerId, requestId, 'erasing', 'Approbation', null)).toBe('unavailable');
      const { rows } = await pool.query('SELECT account_status FROM players WHERE id = $1', [playerId]);
      expect(rows[0]?.account_status).toBe('banned');

      await erasure.tick();
      expect((await pool.query('SELECT 1 FROM players WHERE id = $1', [playerId])).rowCount).toBe(0);
      expect((await pool.query('SELECT 1 FROM library_routes WHERE id = $1', [published.id])).rowCount).toBe(0);
      // Dernier membre effacé : le groupe disparaît avec ses messages, comme à son départ.
      expect((await pool.query('SELECT 1 FROM group_chats WHERE id = $1', [lonelyGroup])).rowCount).toBe(0);
      expect((await pool.query('SELECT 1 FROM group_chat_messages WHERE group_id = $1', [lonelyGroup])).rowCount).toBe(0);
      const { rows: sharedMembers } = await pool.query(
        'SELECT player_id FROM group_chat_members WHERE group_id = $1', [sharedGroup],
      );
      expect(sharedMembers).toEqual([{ player_id: otherId }]);
      expect((await pool.query(
        `SELECT 1 FROM admin_audit_logs WHERE details->>'publisherId' = $1`, [playerId],
      )).rowCount).toBe(0);
      const { rows: savedMessages } = await pool.query(
        'SELECT recipient_id, body, reply_to_id FROM private_messages WHERE sender_id = $1', [otherId],
      );
      expect(savedMessages).toEqual([{ recipient_id: null, body: 'Message du correspondant', reply_to_id: null }]);
      const { rows: savedGroupMessages } = await pool.query(
        `SELECT sender_id, body, reply_to_id FROM group_chat_messages WHERE group_id = $1 AND type = 'text'`,
        [sharedGroup],
      );
      expect(savedGroupMessages).toEqual([{ sender_id: otherId, body: 'Réponse du correspondant', reply_to_id: null }]);
      expect(journal.record).toHaveBeenCalledWith(playerId, requestId);
      expect(receipt).toHaveBeenCalledWith(`${playerId}@example.test`, requestId);
      expect((await pool.query(
        'SELECT 1 FROM privacy_erasure_jobs WHERE request_id = $1', [requestId],
      )).rowCount).toBe(0);
    } finally {
      if (requestId) await pool.query('DELETE FROM privacy_requests WHERE id = $1', [requestId]);
      await pool.query('DELETE FROM admin_audit_logs WHERE admin_id = $1', [officerId]);
      await pool.query('DELETE FROM group_chats WHERE id = ANY($1::uuid[])', [groupIds]);
      await pool.query('DELETE FROM players WHERE id = ANY($1::uuid[])', [[playerId, officerId, otherId]]);
      await pool.end();
    }
  });
});
