import { describe, expect, it } from "vitest";
import {
  groupChatDetailsTitle,
  groupChatSummaryTitle,
  groupChatTitle,
  sortUsernames,
} from "./groupChatName";
import {
  ELOISE,
  groupDetails,
  groupSummary,
  HUGO,
  LEA,
  ME,
  mutualFriend,
  SAM,
} from "./groupChatTestData";

describe("titre d'un groupe", () => {
  it("garde le nom donné par un membre", () => {
    expect(groupChatTitle("Sortie du dimanche", ["Lea", "Hugo"])).toBe(
      "Sortie du dimanche",
    );
  });

  it("compose sans nom les pseudos des autres membres", () => {
    expect(groupChatTitle(null, ["Hugo"])).toBe("Hugo");
    expect(groupChatTitle(null, ["Hugo", "Lea"])).toBe("Hugo et Lea");
    expect(groupChatTitle(null, ["Éloïse", "Hugo", "Lea"])).toBe(
      "Éloïse, Hugo et Lea",
    );
  });

  it("nomme trois membres au plus et compte les autres", () => {
    expect(groupChatTitle(null, ["Ana", "Ben", "Cleo", "Dan"])).toBe(
      "Ana, Ben, Cleo et 1 autre",
    );
    // La liste des groupes ne donne que trois membres : le reste vient du compteur.
    expect(groupChatTitle(null, ["Ana", "Ben", "Cleo"], 23)).toBe(
      "Ana, Ben, Cleo et 20 autres",
    );
  });

  it("dit « Groupe » quand aucun autre membre n'est visible", () => {
    expect(groupChatTitle(null, [])).toBe("Groupe");
  });

  it("range les pseudos comme l'API, sans tenir compte de la casse", () => {
    expect(sortUsernames(["lea", "Hugo", "éloïse"])).toEqual([
      "éloïse",
      "Hugo",
      "lea",
    ]);
  });

  it("compose le titre de la liste avec le nombre de membres, moi compris", () => {
    const summary = groupSummary({
      name: null,
      memberCount: 6,
      members: [ELOISE, HUGO, LEA],
    });

    expect(groupChatSummaryTitle(summary)).toBe(
      "Éloïse, Hugo, Lea et 2 autres",
    );
  });

  it("compose le titre du détail sans le lecteur", () => {
    const joinedAt = "2026-12-06T08:00:00.000Z";
    const details = groupDetails({
      name: null,
      members: [ME, LEA, SAM].map((player) => ({
        player: mutualFriend(player),
        joinedAt,
        isMe: player === ME,
      })),
    });

    expect(groupChatDetailsTitle(details)).toBe("Lea et Sam");
  });
});
