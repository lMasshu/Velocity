import { describe, expect, it } from "vitest";
import {
  GROUP_CHAT_INFO_ROUTE,
  GROUP_CHAT_ROUTE,
  groupChatInfoPath,
  groupChatPath,
  isFromHome,
  messagesPath,
  messagesTabFromSearch,
  NEW_GROUP_CHAT_ROUTE,
  newGroupChatPath,
  privateConversationPath,
} from "./groupChatPaths";
import { GROUP_ID, LEA } from "./groupChatTestData";

describe("adresses de la messagerie de groupe", () => {
  it("déclare les routes des trois pages de groupe", () => {
    expect(NEW_GROUP_CHAT_ROUTE).toBe("/messages/groupes/nouveau");
    expect(GROUP_CHAT_ROUTE).toBe("/messages/groupes/:groupId");
    expect(GROUP_CHAT_INFO_ROUTE).toBe("/messages/groupes/:groupId/infos");
  });

  it("reconnaît une messagerie ouverte depuis l'accueil", () => {
    expect(isFromHome("?boite=accueil")).toBe(true);
    expect(isFromHome("?onglet=groupes&boite=accueil")).toBe(true);
    expect(isFromHome("")).toBe(false);
    expect(isFromHome("?boite=amis")).toBe(false);
  });

  it("lit l'onglet demandé, Conversations par défaut", () => {
    expect(messagesTabFromSearch("?onglet=groupes")).toBe("groups");
    expect(messagesTabFromSearch("?boite=accueil&onglet=groupes")).toBe(
      "groups",
    );
    expect(messagesTabFromSearch("")).toBe("conversations");
    expect(messagesTabFromSearch("?onglet=equipes")).toBe("conversations");
  });

  it("écrit l'adresse de chaque onglet en gardant le contexte de l'accueil", () => {
    expect(messagesPath("conversations", false)).toBe("/messages");
    expect(messagesPath("conversations", true)).toBe("/messages?boite=accueil");
    expect(messagesPath("groups", false)).toBe("/messages?onglet=groupes");
    expect(messagesPath("groups", true)).toBe(
      "/messages?onglet=groupes&boite=accueil",
    );
  });

  it("relit l'onglet et le contexte qu'il vient d'écrire", () => {
    const path = messagesPath("groups", true);
    const search = path.slice(path.indexOf("?"));

    expect(messagesTabFromSearch(search)).toBe("groups");
    expect(isFromHome(search)).toBe(true);
  });

  it("mène à la création, à la discussion et aux informations d'un groupe", () => {
    expect(newGroupChatPath(false, "conversations")).toBe(
      "/messages/groupes/nouveau",
    );
    expect(newGroupChatPath(true, "conversations")).toBe(
      "/messages/groupes/nouveau?boite=accueil",
    );
    expect(newGroupChatPath(true, "groups")).toBe(
      "/messages/groupes/nouveau?onglet=groupes&boite=accueil",
    );
    expect(privateConversationPath(LEA.id, false)).toBe(
      `/amis/${LEA.id}/messages`,
    );
    expect(privateConversationPath("a/b", true)).toBe(
      "/amis/a%2Fb/messages?boite=accueil",
    );
    expect(groupChatPath(GROUP_ID, false)).toBe(
      `/messages/groupes/${GROUP_ID}`,
    );
    expect(groupChatPath(GROUP_ID, true)).toBe(
      `/messages/groupes/${GROUP_ID}?boite=accueil`,
    );
    expect(groupChatInfoPath(GROUP_ID, true)).toBe(
      `/messages/groupes/${GROUP_ID}/infos?boite=accueil`,
    );
  });

  it("encode l'identifiant pour qu'il ne sorte pas du chemin", () => {
    expect(groupChatPath("../../amis?x=1", false)).toBe(
      "/messages/groupes/..%2F..%2Famis%3Fx%3D1",
    );
    expect(groupChatInfoPath("a/b", false)).toBe(
      "/messages/groupes/a%2Fb/infos",
    );
  });
});
