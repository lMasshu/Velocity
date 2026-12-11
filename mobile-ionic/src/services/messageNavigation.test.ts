import { describe, expect, it } from "vitest";
import { pushDestination } from "./androidPush";
import {
  GROUP_ID,
  LEA,
} from "../features/friends/groupChats/groupChatTestData";
import {
  cheminMessagerie,
  cheminProfilMembreGroupe,
  cheminRetourInfosGroupe,
  estLectureDeMessages,
  estPageDeMessagerie,
} from "./messageNavigation";

const peerId = "66fd9c72-a760-4af9-9b97-6cf4b27af761";

describe("pages de la messagerie servies sous /amis", () => {
  it("rattache à la messagerie la conversation ouverte depuis Messages ou une notification", () => {
    expect(estPageDeMessagerie(`/amis/${peerId}/messages`)).toBe(true);
    expect(estPageDeMessagerie(`/amis/${peerId}/messages?boite=accueil`)).toBe(
      true,
    );
    expect(
      estPageDeMessagerie(
        pushDestination({ category: "messages", peerId }) ?? "",
      ),
    ).toBe(true);
  });

  it("rattache à la messagerie le profil consulté depuis cette conversation", () => {
    expect(
      estPageDeMessagerie(`/amis/${peerId}?retour=discussion&boite=accueil`),
    ).toBe(true);
  });

  it("rattache à la messagerie le profil d’un membre ouvert depuis les infos d’un groupe", () => {
    expect(
      estPageDeMessagerie(cheminProfilMembreGroupe(LEA.id, GROUP_ID, false)),
    ).toBe(true);
    expect(
      estPageDeMessagerie(cheminProfilMembreGroupe(LEA.id, GROUP_ID, true)),
    ).toBe(true);
  });

  it("laisse à l’onglet Amis ses listes, ses profils et les discussions lancées d’un profil", () => {
    for (const href of [
      "/amis",
      "/amis?onglet=activites",
      `/amis/${peerId}`,
      `/amis/${peerId}?retour=equipe`,
      `/amis/${peerId}/messages?retour=profil`,
      `/amis/${peerId}?retour=discussion-profil`,
      `/amis/${peerId}/activites/a1`,
    ]) {
      expect(estPageDeMessagerie(href), href).toBe(false);
    }
  });
});

describe("navigation de la messagerie", () => {
  it("garde le contexte de l'accueil et du profil personnel vers la messagerie", () => {
    expect(cheminMessagerie("/accueil")).toBe("/messages?boite=accueil");
    expect(cheminMessagerie("/profil/")).toBe("/messages?boite=accueil");
    expect(cheminMessagerie("/amis")).toBe("/messages");
  });

  describe("profil d'un membre ouvert depuis les infos d'un groupe", () => {
    it("ramène aux infos du groupe, contexte de l'accueil compris", () => {
      const depuisMessages = cheminProfilMembreGroupe(LEA.id, GROUP_ID, false);
      const depuisAccueil = cheminProfilMembreGroupe(LEA.id, GROUP_ID, true);

      expect(depuisMessages).toBe(
        `/amis/${LEA.id}?retour=groupe&groupe=${GROUP_ID}`,
      );
      expect(depuisAccueil).toBe(
        `/amis/${LEA.id}?retour=groupe&groupe=${GROUP_ID}&boite=accueil`,
      );
      expect(cheminRetourInfosGroupe(depuisMessages.split("?")[1])).toBe(
        `/messages/groupes/${GROUP_ID}/infos`,
      );
      expect(cheminRetourInfosGroupe(`?${depuisAccueil.split("?")[1]}`)).toBe(
        `/messages/groupes/${GROUP_ID}/infos?boite=accueil`,
      );
    });

    it("n'invente aucun retour sans contexte de groupe ou avec un identifiant mal formé", () => {
      expect(cheminRetourInfosGroupe("")).toBeNull();
      expect(cheminRetourInfosGroupe("?retour=equipe")).toBeNull();
      expect(cheminRetourInfosGroupe(`?groupe=${GROUP_ID}`)).toBeNull();
      expect(cheminRetourInfosGroupe("?retour=groupe")).toBeNull();
      expect(
        cheminRetourInfosGroupe("?retour=groupe&groupe=..%2F..%2Fparametres"),
      ).toBeNull();
      expect(
        cheminRetourInfosGroupe("?retour=groupe&groupe=pas-un-groupe"),
      ).toBeNull();
    });
  });

  describe("pages où l'arrivée d'un message ne déclenche pas d'avis", () => {
    it("compte la boîte de réception, une conversation et la discussion d'un groupe", () => {
      expect(estLectureDeMessages("/messages")).toBe(true);
      expect(estLectureDeMessages(`/amis/${LEA.id}/messages`)).toBe(true);
      expect(estLectureDeMessages(`/amis/${LEA.id}/messages/`)).toBe(true);
      expect(estLectureDeMessages(`/messages/groupes/${GROUP_ID}`)).toBe(true);
      expect(estLectureDeMessages(`/messages/groupes/${GROUP_ID}/`)).toBe(true);
    });

    it("exclut la création d'un groupe, ses infos, une adresse mal formée et le reste", () => {
      expect(estLectureDeMessages("/messages/groupes/nouveau")).toBe(false);
      expect(estLectureDeMessages(`/messages/groupes/${GROUP_ID}/infos`)).toBe(
        false,
      );
      expect(estLectureDeMessages("/messages/groupes/pas-un-groupe")).toBe(
        false,
      );
      expect(estLectureDeMessages(`/amis/${LEA.id}`)).toBe(false);
      expect(estLectureDeMessages("/accueil")).toBe(false);
    });
  });
});
