import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FriendProfile from "./FriendProfile";
import { GROUP_ID } from "./groupChats/groupChatTestData";
import { apiClient, type FriendProfileDto } from "../../services/apiClient";
import { withAuth } from "../../test/authTestUtils";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("@ionic/react", async (load) => ({
  ...(await load<typeof import("@ionic/react")>()),
  useIonRouter: () => ({ push }),
}));

// Le détail du profil a ses propres tests : seule la navigation compte ici.
vi.mock("./FriendProfileDetails", () => ({
  default: () => <p>Détail du profil</p>,
}));

// Le menu de sécurité a ses propres tests : un bouton simule un blocage réussi.
vi.mock("./PlayerSafetyMenu", () => ({
  default: ({ onBlocked }: { onBlocked: () => void }) => (
    <button type="button" onClick={onBlocked}>
      Simuler le blocage
    </button>
  ),
}));

const LEA_ID = "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71";

const PROFILE: FriendProfileDto = {
  player: {
    id: LEA_ID,
    username: "Lea",
    level: 7,
    experience: 6150,
    createdAt: "2026-09-14T08:30:00.000Z",
  },
  following: false,
  followsMe: false,
  followerCount: 3,
  followingCount: 2,
  activitySummary: null,
};

function renderAt(path: string) {
  return render(
    withAuth(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={[path]}
      >
        <Routes>
          <Route path="/amis/:playerId" element={<FriendProfile />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}

/** Attend le profil chargé : le menu de sécurité n'apparaît qu'avec lui. */
const blockButton = () =>
  screen.findByRole("button", { name: "Simuler le blocage" });

describe("retour depuis le profil d'un joueur", () => {
  beforeEach(() => {
    vi.spyOn(apiClient, "getFriendProfile").mockResolvedValue(PROFILE);
  });

  afterEach(() => {
    push.mockClear();
    vi.restoreAllMocks();
  });

  it.each(["", "&section=membres"])(
    "revient à la section d’équipe d’origine (%s)",
    async (section) => {
      const user = userEvent.setup();
      renderAt(`/amis/${LEA_ID}?retour=equipe${section}`);
      await blockButton();

      const back = screen.getByRole("button", { name: "Retour aux équipes" });
      // Flèche seule : la destination n'est plus écrite, elle reste dans le nom accessible.
      expect(back.textContent).toBe("");
      await user.click(back);

      expect(push).toHaveBeenCalledExactlyOnceWith(
        `/amis?onglet=equipes${section}`,
        "back",
        "replace",
      );
    },
  );

  it("referme sur l'onglet Équipes le profil d'un joueur bloqué depuis une équipe", async () => {
    const user = userEvent.setup();
    renderAt(`/amis/${LEA_ID}?retour=equipe`);

    await user.click(await blockButton());

    expect(push).toHaveBeenCalledExactlyOnceWith(
      "/amis?onglet=equipes",
      "back",
      "replace",
    );
  });

  it("revient aux infos du groupe pour un profil ouvert depuis ses membres", async () => {
    const user = userEvent.setup();
    renderAt(`/amis/${LEA_ID}?retour=groupe&groupe=${GROUP_ID}`);
    await blockButton();

    await user.click(
      screen.getByRole("button", { name: "Retour aux infos du groupe" }),
    );

    expect(push).toHaveBeenCalledExactlyOnceWith(
      `/messages/groupes/${GROUP_ID}/infos`,
      "back",
      "replace",
    );
  });

  it("garde le contexte de l'accueil au retour vers les infos du groupe", async () => {
    const user = userEvent.setup();
    renderAt(`/amis/${LEA_ID}?retour=groupe&groupe=${GROUP_ID}&boite=accueil`);

    await user.click(
      await screen.findByRole("button", {
        name: "Retour aux infos du groupe",
      }),
    );

    expect(push).toHaveBeenCalledExactlyOnceWith(
      `/messages/groupes/${GROUP_ID}/infos?boite=accueil`,
      "back",
      "replace",
    );
  });

  it("referme sur les infos du groupe le profil d'un membre bloqué", async () => {
    const user = userEvent.setup();
    renderAt(`/amis/${LEA_ID}?retour=groupe&groupe=${GROUP_ID}&boite=accueil`);

    await user.click(await blockButton());

    expect(push).toHaveBeenCalledExactlyOnceWith(
      `/messages/groupes/${GROUP_ID}/infos?boite=accueil`,
      "back",
      "replace",
    );
  });

  it.each([
    ["sans contexte", `/amis/${LEA_ID}`],
    ["avec un contexte inconnu", `/amis/${LEA_ID}?retour=inconnu`],
    [
      "avec un groupe mal formé",
      `/amis/${LEA_ID}?retour=groupe&groupe=..%2F..%2Fparametres`,
    ],
    ["avec un groupe absent", `/amis/${LEA_ID}?retour=groupe&boite=accueil`],
  ])(
    "revient à la liste des amis %s, après un blocage aussi",
    async (_cas, path) => {
      const user = userEvent.setup();
      renderAt(path);
      const block = await blockButton();

      await user.click(screen.getByRole("button", { name: "Retour aux amis" }));
      expect(push).toHaveBeenLastCalledWith("/amis", "back", "replace");

      await user.click(block);
      expect(push).toHaveBeenCalledTimes(2);
      expect(push).toHaveBeenLastCalledWith("/amis", "back", "replace");
    },
  );
});
