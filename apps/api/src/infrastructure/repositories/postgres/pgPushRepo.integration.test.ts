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
});
