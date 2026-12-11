import { describe, expect, it } from "vitest";
import type { GroupChatMessageDto } from "../../../services/groupChatsDto";
import {
  formatFriendCount,
  formatUnreadBadge,
  groupChatAuthorName,
  groupChatEventText,
  groupChatPreview,
  quoted,
  type GroupChatEventDto,
} from "./groupChatText";
import { HUGO, LEA, ME, NBSP, SAM } from "./groupChatTestData";

const CREATED_AT = "2026-12-06T08:12:31.402Z";

function event(
  fields: Pick<GroupChatEventDto, "type" | "sender" | "text" | "target">,
): GroupChatEventDto {
  const base = { id: "e-1", createdAt: CREATED_AT };
  switch (fields.type) {
    case "created":
      return {
        ...base,
        type: "created",
        sender: fields.sender,
        text: fields.text,
        target: null,
      };
    case "renamed":
      return {
        ...base,
        type: "renamed",
        sender: fields.sender,
        text: fields.text ?? "",
        target: null,
      };
    case "member_added":
      return {
        ...base,
        type: "member_added",
        sender: fields.sender,
        text: null,
        target: fields.target ?? LEA,
      };
    case "member_left":
      return {
        ...base,
        type: "member_left",
        sender: fields.sender,
        text: null,
        target: null,
      };
  }
}

describe("textes des discussions de groupe", () => {
  it("cite un texte entre guillemets français insécables", () => {
    expect(quoted("Sortie")).toBe(`«${NBSP}Sortie${NBSP}»`);
  });

  it("nomme le lecteur « Toi » et les autres par leur pseudo", () => {
    expect(groupChatAuthorName(ME, ME.id)).toBe("Toi");
    expect(groupChatAuthorName(LEA, ME.id)).toBe("Lea");
  });

  it("raconte la création et le renommage, au tutoiement pour le lecteur", () => {
    expect(
      groupChatEventText(
        event({ type: "created", sender: LEA, text: "Sortie", target: null }),
        ME.id,
      ),
    ).toBe(`Lea a créé le groupe ${quoted("Sortie")}`);
    expect(
      groupChatEventText(
        event({ type: "created", sender: ME, text: "Sortie", target: null }),
        ME.id,
      ),
    ).toBe(`Tu as créé le groupe ${quoted("Sortie")}`);
    // Groupe créé sans nom : aucun nom à citer.
    expect(
      groupChatEventText(
        event({ type: "created", sender: LEA, text: null, target: null }),
        ME.id,
      ),
    ).toBe("Lea a créé le groupe");
    expect(
      groupChatEventText(
        event({ type: "renamed", sender: SAM, text: "Matin", target: null }),
        ME.id,
      ),
    ).toBe(`Sam a renommé le groupe ${quoted("Matin")}`);
  });

  it("raconte un ajout selon son auteur et sa cible", () => {
    expect(
      groupChatEventText(
        event({ type: "member_added", sender: LEA, text: null, target: HUGO }),
        ME.id,
      ),
    ).toBe("Lea a ajouté Hugo");
    expect(
      groupChatEventText(
        event({ type: "member_added", sender: ME, text: null, target: HUGO }),
        ME.id,
      ),
    ).toBe("Tu as ajouté Hugo");
    expect(
      groupChatEventText(
        event({ type: "member_added", sender: LEA, text: null, target: ME }),
        ME.id,
      ),
    ).toBe("Lea t’a fait rejoindre le groupe");
  });

  it("raconte un départ", () => {
    expect(
      groupChatEventText(
        event({ type: "member_left", sender: SAM, text: null, target: null }),
        ME.id,
      ),
    ).toBe("Sam a quitté le groupe");
    expect(
      groupChatEventText(
        event({ type: "member_left", sender: ME, text: null, target: null }),
        ME.id,
      ),
    ).toBe("Tu as quitté le groupe");
  });

  it("résume le dernier message d'un groupe avec son auteur", () => {
    const message = (sender: typeof LEA): GroupChatMessageDto => ({
      id: "m-1",
      type: "text",
      sender,
      text: "Départ à 9 h",
      target: null,
      createdAt: CREATED_AT,
      editedAt: null,
      deleted: false,
      replyTo: null,
    });

    expect(groupChatPreview(message(LEA), ME.id)).toBe(
      `Lea${NBSP}: Départ à 9 h`,
    );
    expect(groupChatPreview(message(ME), ME.id)).toBe(
      `Toi${NBSP}: Départ à 9 h`,
    );
    expect(
      groupChatPreview(
        event({ type: "member_left", sender: SAM, text: null, target: null }),
        ME.id,
      ),
    ).toBe("Sam a quitté le groupe");
    expect(groupChatPreview(null, ME.id)).toBe("Aucun message pour le moment");
  });

  it("plafonne la pastille de non-lus à « 9+ »", () => {
    expect(formatUnreadBadge(1)).toBe("1");
    expect(formatUnreadBadge(9)).toBe("9");
    expect(formatUnreadBadge(10)).toBe("9+");
    expect(formatUnreadBadge(250)).toBe("9+");
  });

  it("accorde le nombre d'amis, sans coupure avant le nom", () => {
    expect(formatFriendCount(1)).toBe(`1${NBSP}ami`);
    expect(formatFriendCount(2)).toBe(`2${NBSP}amis`);
    expect(formatFriendCount(24)).toBe(`24${NBSP}amis`);
  });
});
