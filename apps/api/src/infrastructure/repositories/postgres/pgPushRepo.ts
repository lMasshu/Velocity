import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { questDay, type DailyQuest } from '../../../core/services/dailyQuest.js';
import { dailyQuestOffers } from '../../../core/services/questConfig.js';
import {
  deliverPush, PUSH_PREVIEW_MESSAGES, questCanStart,
  type PushCategory, type PushJob, type PushPreferences, type PushPreviewMessage, type PushTransport,
} from '../../../core/services/pushDelivery.js';
import { visibleAccountSql } from './accountRestriction.js';

type InstallationProof = { secret: string; bindingId: string; replacementId: string };
export type PushTarget = { category: 'messages'; peerId: string; senderName?: string; preview?: PushPreviewMessage[] }
  | { category: 'raids'; raidId: string } | { category: 'quests' };

function hash(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

function hasQuest(day: string, level: number, attempt: DailyQuest | null, now: number): boolean {
  return questCanStart(attempt, now) && dailyQuestOffers(day, level, 'run').some(offer => offer.type === 'distance');
}

export class PgPushRepository {
  constructor(private readonly pool: Pool) {}

  async preferences(playerId: string): Promise<PushPreferences> {
    const { rows } = await this.pool.query<{ category: keyof PushPreferences }>(
      'SELECT category FROM push_preferences WHERE player_id = $1', [playerId],
    );
    const result = { messages: false, quests: false, raids: false, messageSender: false, messageContent: false };
    for (const { category } of rows) result[category] = true;
    return result;
  }

  async setPreferences(playerId: string, changes: Partial<PushPreferences>): Promise<PushPreferences> {
    await this.pool.query(`
      WITH changes AS (SELECT key AS category, value::boolean AS enabled FROM jsonb_each_text($2::jsonb)),
      removed AS (
        DELETE FROM push_preferences p USING changes c
        WHERE p.player_id = $1 AND p.category = c.category AND NOT c.enabled
      )
      INSERT INTO push_preferences (player_id, category)
      SELECT $1, category FROM changes WHERE enabled ON CONFLICT DO NOTHING
    `, [playerId, JSON.stringify(changes)]);
    return this.preferences(playerId);
  }

  async associate(playerId: string, id: string, input: {
    secret: string; bindingId: string | null; nextBindingId: string; token: string; channels: PushCategory[];
  }): Promise<string | null> {
    try {
      const { rows } = await this.pool.query<{ binding_id: string }>(`
        INSERT INTO push_installations (id, player_id, secret_hash, token, channels, binding_id)
        VALUES ($1, $2, $3, $4, $5, $7)
        ON CONFLICT (id) DO UPDATE SET player_id = EXCLUDED.player_id, token = EXCLUDED.token,
          channels = EXCLUDED.channels, binding_id = EXCLUDED.binding_id
        WHERE push_installations.secret_hash = EXCLUDED.secret_hash AND (
          push_installations.binding_id = $6::uuid
          OR (push_installations.binding_id = $7 AND push_installations.player_id = $2)
        ) AND (push_installations.player_id = $2 OR push_installations.binding_id <> $7)
        RETURNING binding_id
      `, [id, playerId, hash(input.secret), input.token, input.channels, input.bindingId, input.nextBindingId]);
      return rows[0]?.binding_id ?? null;
    } catch (error) {
      if ((error as { code?: string }).code === '23505') return null;
      throw error;
    }
  }

  async revoke(id: string, proof: InstallationProof, playerId?: string): Promise<void> {
    // Une révocation arrivée avant le premier PUT réserve déjà sa génération suivante.
    await this.pool.query(`
      INSERT INTO push_installations (id, secret_hash, binding_id, channels)
      SELECT $1, $2, $5, '{}'
      WHERE $4::uuid IS NULL OR EXISTS (SELECT FROM push_installations WHERE id = $1 AND player_id = $4)
      ON CONFLICT (id) DO UPDATE SET token = NULL, channels = '{}', binding_id = EXCLUDED.binding_id
      WHERE push_installations.secret_hash = EXCLUDED.secret_hash AND push_installations.binding_id = $3
        AND ($4::uuid IS NULL OR push_installations.player_id = $4)
    `, [id, hash(proof.secret), proof.bindingId, playerId ?? null, proof.replacementId]);
  }

  async rotateToken(id: string, secret: string, bindingId: string, token: string): Promise<void> {
    try {
      await this.pool.query(`
        UPDATE push_installations i SET token = $4
        FROM players p WHERE p.id = i.player_id AND ${visibleAccountSql('p')}
          AND i.id = $1 AND i.secret_hash = $2 AND i.binding_id = $3
          AND cardinality(i.channels) > 0
      `, [id, hash(secret), bindingId, token]);
    } catch (error) {
      if ((error as { code?: string }).code !== '23505') throw error;
    }
  }

  async target(playerId: string, eventId: string, sending = false): Promise<PushTarget | null> {
    const { rows } = await this.pool.query<{
      category: PushCategory; event_key: string; level: number; attempt: DailyQuest | null;
      sender_id: string | null; sender_name: string | null; preview: PushPreviewMessage[] | null;
      raid_available: boolean;
    }>(`
      SELECT e.category, e.event_key, p.level, q.attempt, sender.id AS sender_id,
        CASE WHEN $3::boolean AND sender.id IS NOT NULL AND EXISTS (
          SELECT FROM push_preferences pref WHERE pref.player_id = p.id AND pref.category = 'messageSender'
        ) THEN sender.username END AS sender_name,
        -- Texte lu à l'envoi seulement, jamais stocké dans la file : les derniers messages
        -- non lus et non supprimés de cet ami, si le destinataire a activé le nom et le contenu.
        CASE WHEN $3::boolean AND sender.id IS NOT NULL AND (
          SELECT count(*) FROM push_preferences pref
          WHERE pref.player_id = p.id AND pref.category IN ('messageSender', 'messageContent')
        ) = 2 THEN (
          SELECT json_agg(json_build_object('text', recent.body, 'sentAt', recent.sent_at) ORDER BY recent.position)
          FROM (
            SELECT unread.body, unread.position,
              floor(extract(epoch FROM unread.created_at) * 1000)::bigint AS sent_at
            FROM private_messages unread
            WHERE unread.recipient_id = p.id AND unread.sender_id = sender.id
              AND unread.read_at IS NULL AND unread.deleted_at IS NULL
            ORDER BY unread.position DESC LIMIT ${PUSH_PREVIEW_MESSAGES}
          ) recent
        ) END AS preview,
        COALESCE(r.status = 'active' AND r.expires_at > now() AND (
          r.cycle_code = 'national' OR ST_Covers(r.territory, (
            SELECT ST_StartPoint(a.track) FROM activities a
            WHERE a.player_id = p.id AND a.track IS NOT NULL ORDER BY a.started_at DESC LIMIT 1
          ))
        ), false) AS raid_available
      FROM push_events e JOIN players p ON p.id = e.player_id
      LEFT JOIN daily_quests q ON q.player_id = p.id AND q.quest_day =
        CASE WHEN e.category = 'quests' THEN e.event_key::date END
      LEFT JOIN private_messages m ON m.id = CASE WHEN e.category = 'messages' THEN e.event_key::uuid END
        AND m.recipient_id = p.id
      LEFT JOIN players sender ON sender.id = m.sender_id AND ${visibleAccountSql('sender')}
        AND EXISTS (SELECT FROM follows WHERE follower_id = p.id AND followed_id = m.sender_id)
        AND EXISTS (SELECT FROM follows WHERE follower_id = m.sender_id AND followed_id = p.id)
        AND NOT EXISTS (SELECT FROM player_blocks b WHERE
          (b.blocker_id = p.id AND b.blocked_id = m.sender_id)
          OR (b.blocker_id = m.sender_id AND b.blocked_id = p.id))
      LEFT JOIN raids r ON r.id = CASE WHEN e.category = 'raids' THEN e.event_key::uuid END
      WHERE e.id = $1 AND e.player_id = $2 AND ${visibleAccountSql('p')}
    `, [eventId, playerId, sending]);
    const row = rows[0];
    if (!row) return null;
    if (row.category === 'messages') return row.sender_id ? {
      category: 'messages', peerId: row.sender_id,
      ...(row.sender_name ? { senderName: row.sender_name } : {}),
      ...(row.preview ? { preview: row.preview } : {}),
    } : null;
    if (row.category === 'raids') {
      if (row.raid_available) return { category: 'raids', raidId: row.event_key };
      return sending ? null : { category: 'quests' };
    }
    const now = Date.now();
    return !sending || (row.event_key === questDay(now) && hasQuest(row.event_key, row.level, row.attempt, now))
      ? { category: 'quests' } : null;
  }

  async scheduleQuests(now = Date.now()): Promise<void> {
    const day = questDay(now);
    const deadline = new Date(Date.parse(day) + 86_400_000);
    let after: string | null = null;
    for (;;) {
      const { rows }: { rows: { id: string; level: number; attempt: DailyQuest | null }[] } = await this.pool.query(`
        SELECT p.id, p.level, q.attempt FROM push_preferences pref
        JOIN players p ON p.id = pref.player_id
        LEFT JOIN daily_quests q ON q.player_id = p.id AND q.quest_day = $1::text::date
        WHERE pref.category = 'quests' AND ${visibleAccountSql('p')}
          AND ($2::uuid IS NULL OR p.id > $2)
          AND EXISTS (SELECT FROM push_installations i
            WHERE i.player_id = p.id AND i.token IS NOT NULL AND 'quests' = ANY(i.channels))
          AND NOT EXISTS (SELECT FROM push_events e
            WHERE e.player_id = p.id AND e.category = 'quests' AND e.event_key = $1::text)
        ORDER BY p.id LIMIT 200
      `, [day, after]);
      if (!rows.length) break;
      const players = rows.filter(row => hasQuest(day, row.level, row.attempt, now)).map(row => row.id);
      if (players.length) await this.pool.query(
        `SELECT enqueue_android_push(id, 'quests', $2, $3) FROM unnest($1::uuid[]) AS candidates(id)`,
        [players, day, deadline],
      );
      after = rows.at(-1)!.id;
    }
    await this.pool.query("DELETE FROM push_events WHERE expires_at < now() - interval '7 days'");
    await this.pool.query("DELETE FROM push_installations WHERE player_id IS NULL AND created_at < now() - interval '7 days'");
  }

  async dispatch(transport: PushTransport): Promise<void> {
    const { rows } = await this.pool.query<PushJob & { playerId: string }>(`
      WITH next AS (
        SELECT d.event_id, d.installation_id FROM push_deliveries d
        JOIN push_events e ON e.id = d.event_id
        WHERE NOT d.finished AND d.due_at <= now() AND e.expires_at > now()
        ORDER BY d.due_at LIMIT 20 FOR UPDATE OF d SKIP LOCKED
      )
      UPDATE push_deliveries d SET lease = gen_random_uuid(), due_at = now() + interval '1 minute',
        attempts = d.attempts + 1
      FROM next n, push_events e
      WHERE d.event_id = n.event_id AND d.installation_id = n.installation_id AND e.id = n.event_id
      RETURNING d.event_id AS "eventId", d.installation_id AS "installationId", d.binding_id AS "bindingId",
        d.lease, d.attempts, e.player_id AS "playerId", e.category, e.expires_at AS "expiresAt"
    `);
    await Promise.all(rows.map(async job => {
      const target = await this.target(job.playerId, job.eventId, true);
      const { rows: installations } = await this.pool.query<{ token: string }>(`
        SELECT i.token FROM push_installations i JOIN push_preferences p ON p.player_id = i.player_id
        JOIN players account ON account.id = i.player_id
        WHERE i.id = $1 AND i.binding_id = $2 AND i.player_id = $3 AND p.category = $4
          AND ${visibleAccountSql('account')}
          AND i.token IS NOT NULL AND $4 = ANY(i.channels)
      `, [job.installationId, job.bindingId, job.playerId, job.category]);
      const token = installations[0]?.token;
      const now = new Date();
      const nextQuotaCheck = new Date(+now + 300_000);
      const result = !target && token && job.category === 'quests' && nextQuotaCheck < job.expiresAt
        ? { kind: 'retry' as const, at: nextQuotaCheck }
        : await deliverPush(job, target && token ? {
          token, ...(target.category === 'messages'
            ? { peerId: target.peerId, senderName: target.senderName, preview: target.preview } : {}),
        } : null, transport, now);
      await this.pool.query(`
        WITH settled AS (
          UPDATE push_deliveries SET finished = $4, due_at = COALESCE($5, due_at), lease = NULL
          WHERE event_id = $1 AND installation_id = $2 AND lease = $3 RETURNING binding_id
        )
        UPDATE push_installations SET token = NULL
        WHERE $6 AND id = $2 AND token = $7 AND binding_id IN (SELECT binding_id FROM settled)
      `, [job.eventId, job.installationId, job.lease, result.kind !== 'retry',
        result.kind === 'retry' ? result.at : null, result.kind === 'invalid-token', token ?? null]);
    }));
  }
}
