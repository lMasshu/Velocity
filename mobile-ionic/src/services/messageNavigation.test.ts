import { describe, expect, it } from "vitest";
import { pushDestination } from "./androidPush";
import { estPageDeMessagerie } from "./messageNavigation";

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
