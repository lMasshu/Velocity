import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import BlockedPlayersSection from "./BlockedPlayersSection";
import { apiClient, type PublicPlayerDto } from "../../services/apiClient";

const player = (
  id: string,
  username: string,
  avatarUrl: string | null = null,
): PublicPlayerDto => ({
  id,
  username,
  level: 3,
  experience: 2100,
  createdAt: "2026-01-01T00:00:00.000Z",
  avatarUrl,
});

function openList() {
  render(<BlockedPlayersSection />);
  fireEvent.click(
    screen.getByRole("button", { name: "Voir les comptes bloqués" }),
  );
}

describe("comptes bloqués (Paramètres)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("replie la liste derrière un bouton et ne la charge qu'à l'ouverture", async () => {
    const load = vi.spyOn(apiClient, "getBlockedPlayers").mockResolvedValue([]);
    render(<BlockedPlayersSection />);

    const toggle = screen.getByRole("button", {
      name: "Voir les comptes bloqués",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(load).not.toHaveBeenCalled();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAccessibleName("Masquer les comptes bloqués");
    expect(
      await screen.findByText("Tu n'as bloqué personne."),
    ).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(screen.queryByText("Tu n'as bloqué personne.")).toBeNull();
    fireEvent.click(toggle);
    expect(load).toHaveBeenCalledOnce();
  });

  it("affiche la photo de profil, ou l'initiale sans photo", async () => {
    vi.spyOn(apiClient, "getBlockedPlayers").mockResolvedValue([
      player("bob", "bob", "/api/players/bob/avatar?v=1"),
      player("zoe", "zoé"),
    ]);
    openList();

    const [bob, zoe] = await screen.findAllByRole("listitem");
    const photo = bob.querySelector("img");
    expect(photo).not.toBeNull();
    expect(photo!.getAttribute("src")).toContain("/api/players/bob/avatar?v=1");
    expect(zoe.querySelector("img")).toBeNull();
    expect(zoe.querySelector(".blocked-player-avatar")).toHaveTextContent(
      /^Z$/,
    );
  });

  it("liste les comptes bloqués et débloque au clic", async () => {
    vi.spyOn(apiClient, "getBlockedPlayers").mockResolvedValue([
      player("bob", "Bob"),
      player("zoe", "Zoé"),
    ]);
    const unblock = vi.spyOn(apiClient, "unblockPlayer").mockResolvedValue();
    openList();

    const list = await screen.findByRole("list", { name: "Comptes bloqués" });
    expect(list).toHaveTextContent("Bob");
    expect(list).toHaveTextContent("Zoé");

    fireEvent.click(screen.getByRole("button", { name: "Débloquer Bob" }));
    expect(await screen.findByText("Bob est débloqué.")).toBeInTheDocument();
    expect(unblock).toHaveBeenCalledWith("bob");
    expect(screen.queryByRole("button", { name: "Débloquer Bob" })).toBeNull();
    expect(screen.getByRole("button", { name: "Débloquer Zoé" })).toBeEnabled();
  });

  it("propose de réessayer si la liste ne se charge pas", async () => {
    const load = vi
      .spyOn(apiClient, "getBlockedPlayers")
      .mockRejectedValueOnce(new Error("hors ligne"))
      .mockResolvedValueOnce([player("bob", "Bob")]);
    openList();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger les comptes bloqués",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(
      await screen.findByRole("button", { name: "Débloquer Bob" }),
    ).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("garde le compte dans la liste si le déblocage échoue", async () => {
    vi.spyOn(apiClient, "getBlockedPlayers").mockResolvedValue([
      player("bob", "Bob"),
    ]);
    vi.spyOn(apiClient, "unblockPlayer").mockRejectedValue(
      new Error("hors ligne"),
    );
    openList();
    fireEvent.click(
      await screen.findByRole("button", { name: "Débloquer Bob" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de débloquer Bob",
    );
    expect(
      screen.getByRole("button", { name: "Débloquer Bob" }),
    ).toBeInTheDocument();
  });
});
