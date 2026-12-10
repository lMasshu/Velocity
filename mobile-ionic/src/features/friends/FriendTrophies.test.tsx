import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  apiClient,
  type FriendAchievementsDto,
  type FriendTrophyDto,
} from "../../services/apiClient";
import FriendTrophies, { VISIBLE_TROPHIES } from "./FriendTrophies";

const trophy = (
  id: string,
  rarity: FriendTrophyDto["rarity"],
  sport: string | null = null,
): FriendTrophyDto => ({
  id,
  name: `Trophée ${id}`,
  description: `Objectif ${id}.`,
  rarity,
  sport,
});

const showcase: FriendAchievementsDto = {
  trophies: [
    {
      id: "trail-climb-500",
      name: "Chèvre des montagnes",
      description: "Gravir 500 m de D+ en une sortie trail.",
      rarity: "rare",
      sport: "trail",
    },
    trophy("first-activity", "common"),
  ],
  collectionSize: 42,
  exploits: {
    longestDistance: { sport: "bike", value: 52300 },
    biggestClimb: { sport: "trail", value: 850 },
    bestWeeklyStreak: 6,
    questsCompleted: 14,
  },
};

describe("trophées et exploits d’un autre joueur", () => {
  let load: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    load = vi
      .spyOn(apiClient, "getFriendAchievements")
      .mockResolvedValue(showcase);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("présente les records et les trophées acquis avec leur rareté", async () => {
    render(<FriendTrophies playerId="lea" visible />);

    const list = await screen.findByRole("list", { name: "Trophées" });
    expect(load).toHaveBeenCalledWith("lea", expect.any(AbortSignal));
    const rows = within(list).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(
      "Chèvre des montagnesRare · TrailGravir 500 m de D+ en une sortie trail.",
    );
    expect(rows[0]).toHaveClass("sq-trophy-rare");
    expect(rows[1]).toHaveTextContent("Commune · Toutes disciplines");
    expect(screen.getByText("2 / 42")).toHaveTextContent(
      "2 / 42 trophées débloqués",
    );

    const exploit = (label: string) => screen.getByText(label).closest("div");
    expect(exploit("Plus longue sortie")).toHaveTextContent("52,3 kmVélo");
    expect(exploit("Plus gros dénivelé")).toHaveTextContent("850 m D+Trail");
    expect(exploit("Meilleure série")).toHaveTextContent("6 semaines");
    expect(exploit("Défis du jour réussis")).toHaveTextContent("14");
    expect(screen.queryByText(/quêtes?/i)).toBeNull();
  });

  it("montre six trophées puis déplie la collection", async () => {
    const trophies = Array.from({ length: VISIBLE_TROPHIES + 2 }, (_, index) =>
      trophy(`t${index}`, "common"),
    );
    load.mockResolvedValue({ ...showcase, trophies });
    render(<FriendTrophies playerId="lea" visible />);

    const list = await screen.findByRole("list", { name: "Trophées" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(
      VISIBLE_TROPHIES,
    );
    const toggle = screen.getByRole("button", { name: "Voir les 8 trophées" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    expect(within(list).getAllByRole("listitem")).toHaveLength(8);
    expect(
      screen.getByRole("button", { name: "Afficher moins" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("invite à suivre le joueur sans rien demander au serveur", () => {
    render(<FriendTrophies playerId="lea" visible={false} />);

    expect(
      screen.getByText(
        "Suis ce joueur pour voir ses trophées et ses exploits.",
      ),
    ).toBeVisible();
    expect(load).not.toHaveBeenCalled();
  });

  it("explique le refus du serveur sans inviter à suivre un joueur déjà suivi", async () => {
    load.mockRejectedValue(new ApiError("Réservé", 403));
    render(<FriendTrophies playerId="lea" visible />);

    expect(
      await screen.findByText("Ces trophées sont réservés à ses amis."),
    ).toBeVisible();
  });

  it("annonce le chargement, puis propose de réessayer après une erreur", async () => {
    load.mockRejectedValueOnce(new Error("Réseau"));
    render(<FriendTrophies playerId="lea" visible />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Chargement des trophées…",
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger ses trophées.",
    );

    fireEvent.click(screen.getByText("Réessayer"));
    expect(
      await screen.findByRole("list", { name: "Trophées" }),
    ).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("distingue un joueur qui n’a encore rien débloqué", async () => {
    load.mockResolvedValue({
      trophies: [],
      collectionSize: 42,
      exploits: {
        longestDistance: null,
        biggestClimb: null,
        bestWeeklyStreak: 0,
        questsCompleted: 0,
      },
    });
    render(<FriendTrophies playerId="lea" visible />);

    const empty = await screen.findByText(/Pas encore de trophée ni d’exploit/);
    expect(empty).toBeVisible();
    expect(empty).toHaveTextContent(
      "Pas encore de trophée ni d’exploit : ses premières sorties et ses premiers défis du jour les débloqueront.",
    );
    expect(empty).not.toHaveTextContent(/quêtes?/i);
    expect(screen.getByText("0 / 42")).toBeVisible();
  });
});
