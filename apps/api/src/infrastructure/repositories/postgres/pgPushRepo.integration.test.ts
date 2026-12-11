import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { questDay } from "../../../core/services/dailyQuest.js";
import { buildApp } from "../../http/app.js";
import { PgPrivateMessageRepository } from "./pgPrivateMessageRepo.js";
import { PgPushRepository } from "./pgPushRepo.js";

const url = process.env.TEST_DATABASE_URL;
// Les défis expirent à minuit UTC. Un défi encore actif à moins de 5 min de la fin du jour
// n'est pas relancé (expiresAt < prochaine vérification) : le scénario n'a alors plus de sens.
const MIN_BEFORE_UTC_DAY_END = 6 * 60_000;
const nearUtcDayEnd = () =>
  Date.now() % 86_400_000 > 86_400_000 - MIN_BEFORE_UTC_DAY_END;

describe.skipIf(!url)("livraison Android PostGIS", () => {
  it.skipIf(nearUtcDayEnd())(
    "cible le destinataire, respecte ses préférences et invalide les livraisons du compte quitté",
    async () => {
      const schema = `push_${randomUUID().replaceAll("-", "")}`;
      const admin = new pg.Pool({ connectionString: url });
      const pool = new pg.Pool({
        connectionString: url,
        options: `-c search_path=${schema},public`,
      });
      const repo = new PgPushRepository(pool);
      const app = await buildApp({
        pushRepo: repo,
        jwtSecret: "push-recipe-secret-123456789-123456789",
      });
      try {
        await admin.query(`CREATE SCHEMA ${schema}`);
        await pool.query(
          await readFile(
            new URL("../../../../../../database/init.sql", import.meta.url),
            "utf8",
          ),
        );
        await pool.query(
          await readFile(
            new URL(
              "../../../../../../database/migrations/028_android_push.sql",
              import.meta.url,
            ),
            "utf8",
          ),
        );
        const {
          rows: [a, b],
        } = await pool.query<{ id: string }>(`
        INSERT INTO players (username, email, password_hash) VALUES
          ('emetteur', 'a@push.example', 'hash'), ('destinataire', 'b@push.example', 'hash') RETURNING id
      `);
        await pool.query(
          "INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2), ($2, $1)",
          [a.id, b.id],
        );
        const headers = {
          authorization: `Bearer ${app.jwt.sign({ sub: b.id })}`,
        };
        expect(
          (await app.inject({ url: "/api/push/preferences" })).statusCode,
        ).toBe(401);
        expect(
          (await app.inject({ url: "/api/push/preferences", headers })).json(),
        ).toEqual({
          messages: false,
          quests: false,
          raids: false,
          messageSender: false,
          messageContent: false,
        });
        expect(
          (
            await app.inject({
              method: "PATCH",
              url: "/api/push/preferences",
              headers,
              payload: { messages: true },
            })
          ).json(),
        ).toEqual({
          messages: true,
          quests: false,
          raids: false,
          messageSender: false,
          messageContent: false,
        });
        await repo.setPreferences(a.id, { messages: true });

        const installation = randomUUID();
        const secret = "a".repeat(64);
        const first = {
          secret,
          token: "b-one",
          bindingId: null,
          nextBindingId: randomUUID(),
          channels: ["messages" as const],
        };
        const notYetInstalled = randomUUID();
        const nextSession = randomUUID();
        await repo.revoke(notYetInstalled, {
          secret,
          bindingId: first.nextBindingId,
          replacementId: nextSession,
        });
        expect(
          await repo.associate(b.id, notYetInstalled, {
            ...first,
            token: "late",
          }),
        ).toBeNull();
        expect(
          await repo.associate(a.id, notYetInstalled, {
            ...first,
            token: "new-session",
            bindingId: nextSession,
            nextBindingId: randomUUID(),
          }),
        ).toBeTruthy();
        const bindingId = await repo.associate(b.id, installation, first);
        expect(bindingId).toBeTruthy();
        expect(await repo.associate(b.id, installation, first)).toEqual(
          bindingId,
        );
        await repo.associate(b.id, randomUUID(), { ...first, token: "b-two" });
        await repo.associate(a.id, randomUUID(), { ...first, token: "a-one" });
        expect(
          await repo.associate(a.id, installation, {
            ...first,
            bindingId,
            secret: "b".repeat(64),
          }),
        ).toBeNull();

        const messages = new PgPrivateMessageRepository(pool);
        const input = {
          senderId: a.id,
          recipientId: b.id,
          text: "Confidentiel",
          clientMessageId: randomUUID(),
        };
        const [original, replay] = await Promise.all([
          messages.send(input),
          messages.send(input),
        ]);
        expect(original).toEqual(replay);
        const send = vi.fn().mockResolvedValue({ kind: "accepted" });
        await Promise.all([repo.dispatch({ send }), repo.dispatch({ send })]);
        expect(send.mock.calls.map(([token]) => token).sort()).toEqual([
          "b-one",
          "b-two",
        ]);
        expect(JSON.stringify(send.mock.calls)).not.toContain("Confidentiel");
        expect(
          send.mock.calls.every(([, data]) => !("senderName" in data)),
        ).toBe(true);
        const eventId: string = send.mock.calls[0][1].eventId;
        const targetUrl = `/api/push/events/${eventId}/target`;
        expect((await app.inject({ url: targetUrl, headers })).json()).toEqual({
          category: "messages",
          peerId: a.id,
        });
        expect(
          (
            await app.inject({
              url: targetUrl,
              headers: {
                authorization: `Bearer ${app.jwt.sign({ sub: a.id })}`,
              },
            })
          ).statusCode,
        ).toBe(404);

        send.mockClear();
        await messages.send({ ...input, clientMessageId: randomUUID() });
        expect(
          (
            await app.inject({
              method: "PATCH",
              url: "/api/push/preferences",
              headers,
              payload: { messageSender: true },
            })
          ).json(),
        ).toMatchObject({ messages: true, messageSender: true });
        await repo.dispatch({ send });
        expect(send).toHaveBeenCalledTimes(2);
        expect(
          send.mock.calls.every(([, data]) => data.senderName === "emetteur"),
        ).toBe(true);
        expect((await app.inject({ url: targetUrl, headers })).json()).toEqual({
          category: "messages",
          peerId: a.id,
        });

        send.mockClear();
        await messages.send({ ...input, clientMessageId: randomUUID() });
        const replacementId = randomUUID();
        await repo.revoke(installation, {
          secret,
          bindingId: bindingId!,
          replacementId,
        });
        expect(
          await repo.associate(b.id, installation, { ...first, bindingId }),
        ).toBeNull();
        expect(
          await repo.associate(a.id, installation, {
            ...first,
            bindingId: replacementId,
            nextBindingId: randomUUID(),
          }),
        ).toBeTruthy();
        await repo.dispatch({ send });
        expect(send.mock.calls.map(([token]) => token)).toEqual(["b-two"]);

        send.mockClear();
        await messages.send({ ...input, clientMessageId: randomUUID() });
        await repo.setPreferences(b.id, { messages: false });
        await repo.dispatch({ send });
        expect(send).not.toHaveBeenCalled();
        await pool.query(
          "DELETE FROM follows WHERE follower_id = $1 AND followed_id = $2",
          [a.id, b.id],
        );
        expect((await app.inject({ url: targetUrl, headers })).statusCode).toBe(
          404,
        );

        await repo.setPreferences(b.id, { quests: true });
        await repo.associate(b.id, randomUUID(), {
          ...first,
          token: "b-quests",
          channels: ["quests" as const],
        });
        await Promise.all([repo.scheduleQuests(), repo.scheduleQuests()]);
        const day = questDay(Date.now());
        await pool.query(
          `INSERT INTO daily_quests (player_id, quest_day, attempt) VALUES ($1, $2, $3)`,
          [b.id, day, { status: "active", expiresAt: Date.now() + 60_000 }],
        );
        await repo.dispatch({ send });
        expect(send).not.toHaveBeenCalled();
        await pool.query(
          'UPDATE daily_quests SET attempt = \'{"status":"abandoned"}\' WHERE player_id = $1',
          [b.id],
        );
        await pool.query(
          `UPDATE push_deliveries SET due_at = now() WHERE NOT finished`,
        );
        await repo.dispatch({ send });
        expect(send.mock.calls.map(([token]) => token)).toEqual(["b-quests"]);
      } finally {
        await app.close();
        await pool.end();
        await admin.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin.end();
      }
    },
  );

  it("n’envoie le texte des derniers non-lus qu’avec le nom et le contenu activés, jamais à la lecture", async () => {
    const schema = `push_${randomUUID().replaceAll("-", "")}`;
    const admin = new pg.Pool({ connectionString: url });
    const pool = new pg.Pool({
      connectionString: url,
      options: `-c search_path=${schema},public`,
    });
    const repo = new PgPushRepository(pool);
    const app = await buildApp({
      pushRepo: repo,
      jwtSecret: "push-recipe-secret-123456789-123456789",
    });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(
        await readFile(
          new URL("../../../../../../database/init.sql", import.meta.url),
          "utf8",
        ),
      );
      const {
        rows: [a, b],
      } = await pool.query<{ id: string }>(`
        INSERT INTO players (username, email, password_hash) VALUES
          ('emetteur', 'a@apercu.example', 'hash'), ('destinataire', 'b@apercu.example', 'hash') RETURNING id
      `);
      await pool.query(
        "INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2), ($2, $1)",
        [a.id, b.id],
      );
      const headers = {
        authorization: `Bearer ${app.jwt.sign({ sub: b.id })}`,
      };
      expect(
        (
          await app.inject({
            method: "PATCH",
            url: "/api/push/preferences",
            headers,
            payload: { messages: true, messageContent: true },
          })
        ).json(),
      ).toEqual({
        messages: true,
        quests: false,
        raids: false,
        messageSender: false,
        messageContent: true,
      });
      await repo.associate(b.id, randomUUID(), {
        secret: "c".repeat(64),
        token: "b-apercu",
        bindingId: null,
        nextBindingId: randomUUID(),
        channels: ["messages" as const],
      });

      const messages = new PgPrivateMessageRepository(pool);
      const sent: string[] = [];
      for (let index = 1; index <= 8; index += 1) {
        const message = await messages.send({
          senderId: a.id,
          recipientId: b.id,
          clientMessageId: randomUUID(),
          text: `Message ${index}`,
        });
        if (typeof message === "string") throw new Error(message);
        sent.push(message.id);
      }
      // Le 1er est lu, le 7e supprimé : restent 2 à 6 et 8, dont les 5 derniers partent.
      expect(await messages.markRead(b.id, a.id, sent[0])).toBe("marked");
      expect(
        await messages.remove({ playerId: a.id, peerId: b.id, messageId: sent[6], now: new Date() }),
      ).toBe("deleted");

      // Contenu sans le nom : aucun texte, la notification n'aurait pas d'auteur.
      const send = vi.fn().mockResolvedValue({ kind: "accepted" });
      await repo.dispatch({ send });
      expect(send).toHaveBeenCalled();
      expect(JSON.stringify(send.mock.calls)).not.toContain("Message 8");

      await repo.setPreferences(b.id, { messageSender: true });
      await pool.query("UPDATE push_deliveries SET finished = false, due_at = now(), lease = NULL");
      send.mockClear();
      await repo.dispatch({ send });
      const data = send.mock.calls[0][1];
      expect(data.senderName).toBe("emetteur");
      expect(JSON.parse(data.messages).map((m: { text: string }) => m.text)).toEqual([
        "Message 3", "Message 4", "Message 5", "Message 6", "Message 8",
      ]);
      expect(JSON.parse(data.messages)[0].sentAt).toEqual(expect.any(Number));

      // La route lue par l'application à l'ouverture ne renvoie jamais le texte.
      const target = await app.inject({ url: `/api/push/events/${data.eventId}/target`, headers });
      expect(target.json()).toEqual({ category: "messages", peerId: a.id });

      // Expéditeur bloqué (dans un sens puis dans l'autre), puis suspendu : ni nom ni texte,
      // et la livraison s'arrête, comme pour un joueur introuvable.
      const hidden = [
        {
          hide: "INSERT INTO player_blocks (blocker_id, blocked_id) VALUES ($1, $2)",
          restore: "DELETE FROM player_blocks WHERE blocker_id = $1 AND blocked_id = $2",
          params: [b.id, a.id],
        },
        {
          hide: "INSERT INTO player_blocks (blocker_id, blocked_id) VALUES ($1, $2)",
          restore: "DELETE FROM player_blocks WHERE blocker_id = $1 AND blocked_id = $2",
          params: [a.id, b.id],
        },
        {
          hide: "UPDATE players SET account_status = 'suspended' WHERE id = $1",
          restore: "UPDATE players SET account_status = 'active' WHERE id = $1",
          params: [a.id],
        },
      ];
      for (const { hide, restore, params } of hidden) {
        await pool.query(hide, params);
        await pool.query("UPDATE push_deliveries SET finished = false, due_at = now(), lease = NULL");
        send.mockClear();
        await repo.dispatch({ send });
        expect(send).not.toHaveBeenCalled();
        await pool.query(restore, params);
      }
      // Témoin : rétabli, l'expéditeur retrouve nom et texte.
      await pool.query("UPDATE push_deliveries SET finished = false, due_at = now(), lease = NULL");
      send.mockClear();
      await repo.dispatch({ send });
      expect(JSON.parse(send.mock.calls[0][1].messages)).toHaveLength(5);

      // Plus d'ami réciproque : ni nom ni texte, et la livraison s'arrête.
      await pool.query("DELETE FROM follows WHERE follower_id = $1", [a.id]);
      await pool.query("UPDATE push_deliveries SET finished = false, due_at = now(), lease = NULL");
      send.mockClear();
      await repo.dispatch({ send });
      expect(send).not.toHaveBeenCalled();

      // Couper le nom efface aussi le choix du contenu : le texte ne repartira pas sans un
      // nouveau geste quand le nom sera rallumé.
      for (const payload of [{ messageSender: false }, { messageSender: true }]) {
        await app.inject({ method: "PATCH", url: "/api/push/preferences", headers, payload });
      }
      expect(await repo.preferences(b.id)).toMatchObject({ messageSender: true, messageContent: false });
    } finally {
      await app.close();
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  });
});
