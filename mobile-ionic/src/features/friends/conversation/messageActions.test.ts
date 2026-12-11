import { describe, expect, it } from "vitest";
import { ApiError } from "../../../services/apiClient";
import type { ConversationMessageEntry } from "./conversationEntry";
import {
  canStillEdit,
  excerpt,
  MESSAGE_EDIT_WINDOW_MS,
  messageActions,
  messageRefusalOf,
  messageRefusalText,
  quoteText,
  replyLabel,
} from "./messageActions";

const NOW = Date.parse("2026-12-11T10:00:00.000Z");
const ME = { id: "moi", username: "Toi" };
const LEA = { id: "lea", username: "Léa" };
const HUGO = { id: "hugo", username: "Hugo" };

function entry(
  change: Partial<ConversationMessageEntry> = {},
): ConversationMessageEntry {
  return {
    kind: "message",
    id: "m-1",
    createdAt: new Date(NOW - 60_000).toISOString(),
    author: ME,
    text: "Sortie samedi ?",
    edited: false,
    deleted: false,
    replyTo: null,
    ...change,
  };
}

describe("actions du menu d’un message", () => {
  it("propose tout sur mon message récent", () => {
    expect(
      messageActions(entry(), { mine: true, quoteLoaded: false, now: NOW }),
    ).toEqual(["reply", "copy", "edit", "delete"]);
  });

  it("ne propose que répondre et copier sur un message reçu", () => {
    expect(
      messageActions(entry({ author: LEA }), {
        mine: false,
        quoteLoaded: false,
        now: NOW,
      }),
    ).toEqual(["reply", "copy"]);
  });

  it("ne propose plus de modifier après 15 minutes", () => {
    const old = entry({
      createdAt: new Date(NOW - MESSAGE_EDIT_WINDOW_MS).toISOString(),
    });
    expect(
      messageActions(old, { mine: true, quoteLoaded: false, now: NOW }),
    ).toEqual(["reply", "copy", "delete"]);
    expect(canStillEdit(old.createdAt, NOW - 1)).toBe(true);
    expect(canStillEdit("pas une date", NOW)).toBe(false);
  });

  it("ne propose rien sur un message supprimé", () => {
    expect(
      messageActions(entry({ deleted: true }), {
        mine: true,
        quoteLoaded: false,
        now: NOW,
      }),
    ).toEqual([]);
  });

  it("propose de revoir un message cité chargé, sauf s’il est indisponible", () => {
    const quote = {
      id: "m-0",
      author: LEA,
      text: "Go",
      state: "visible" as const,
    };
    const reply = entry({ author: LEA, replyTo: quote });
    expect(
      messageActions(reply, { mine: false, quoteLoaded: true, now: NOW }),
    ).toEqual(["reply", "copy", "quote"]);
    expect(
      messageActions(
        entry({
          replyTo: { ...quote, author: null, text: null, state: "unavailable" },
        }),
        { mine: false, quoteLoaded: true, now: NOW },
      ),
    ).toEqual(["reply", "copy"]);
  });
});

describe("citation", () => {
  const quote = (author: typeof LEA | null) => ({
    id: "m-0",
    author,
    text: "Départ du parc",
    state: "visible" as const,
  });

  it("nomme qui répond à qui", () => {
    expect(replyLabel(entry(), quote(LEA), ME.id)).toBe("Tu as répondu à Léa");
    expect(replyLabel(entry(), quote(ME), ME.id)).toBe(
      "Tu as répondu à ton message",
    );
    expect(replyLabel(entry({ author: LEA }), quote(ME), ME.id)).toBe(
      "Léa t’a répondu",
    );
    expect(replyLabel(entry({ author: LEA }), quote(LEA), ME.id)).toBe(
      "Léa a répondu à son message",
    );
    expect(replyLabel(entry({ author: HUGO }), quote(LEA), ME.id)).toBe(
      "Hugo a répondu à Léa",
    );
    expect(replyLabel(entry({ author: HUGO }), quote(null), ME.id)).toBe(
      "Hugo a répondu à un message",
    );
  });

  it("affiche l’état d’un message cité supprimé ou indisponible", () => {
    expect(quoteText({ ...quote(LEA), state: "deleted", text: null })).toBe(
      "Message supprimé",
    );
    expect(
      quoteText({ ...quote(null), state: "unavailable", text: null }),
    ).toBe("Message indisponible");
  });

  it("réduit un extrait à une ligne", () => {
    expect(excerpt("Départ\n\n du parc")).toBe("Départ du parc");
    expect(excerpt("a".repeat(10), 5)).toBe("aaaa…");
  });
});

describe("refus propres à un message", () => {
  it.each([
    ["MESSAGE_NOT_FOUND", 404],
    ["EDIT_WINDOW_CLOSED", 409],
    ["MESSAGE_DELETED", 409],
    ["REPLY_UNAVAILABLE", 409],
  ])("reconnaît %s", (code, status) => {
    expect(messageRefusalOf(new ApiError("Refus", status, code))).toBe(code);
  });

  it("ignore les autres erreurs, même un code hérité de l’objet", () => {
    expect(messageRefusalOf(new ApiError("Joueur introuvable.", 404))).toBe(
      null,
    );
    expect(messageRefusalOf(new ApiError("x", 409, "toString"))).toBe(null);
    expect(messageRefusalOf(new Error("réseau"))).toBe(null);
  });

  it("écrit le délai de modification", () => {
    expect(messageRefusalText("EDIT_WINDOW_CLOSED")).toBe(
      "Le délai de 15 minutes pour modifier ce message est passé.",
    );
  });
});
