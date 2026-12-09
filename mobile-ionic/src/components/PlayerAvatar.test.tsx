import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PlayerAvatar from "./PlayerAvatar";
import { apiClient } from "../services/apiClient";

describe("PlayerAvatar", () => {
  it("affiche l'initiale du pseudo sans photo", () => {
    const { container } = render(
      <PlayerAvatar username="mathieu_sueur" className="friends-avatar" />,
    );
    expect(screen.getByText("M")).toHaveClass("friends-avatar");
    expect(container.querySelector("img")).toBeNull();
  });

  it("affiche la photo depuis l'API quand le joueur en a une", () => {
    const { container } = render(
      <PlayerAvatar
        username="test"
        avatarUrl="/api/players/p1/avatar?v=1"
        className="friends-avatar"
      />,
    );
    const img = container.querySelector("img");
    expect(img).toHaveAttribute(
      "src",
      apiClient.resolveUrl("/api/players/p1/avatar?v=1"),
    );
    expect(img).toHaveAttribute("alt", "");
    expect(screen.queryByText("T")).toBeNull();
  });

  it("revient à l'initiale si l'image ne se charge pas", () => {
    const { container } = render(
      <PlayerAvatar username="test" avatarUrl="/api/players/p1/avatar?v=1" />,
    );
    fireEvent.error(container.querySelector("img")!);
    expect(screen.getByText("T")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("PlayerAvatar avec un cadre", () => {
  it("dessine le cadre connu par-dessus la photo, sans la réduire", () => {
    const { container } = render(
      <PlayerAvatar username="test" frame="frame-level-100" />,
    );
    const root = container.firstElementChild!;
    expect(root).toHaveAttribute("data-frame", "frame-level-100");

    const svg = container.querySelector("svg.sq-player-avatar-frame");
    expect(svg).toHaveClass("sq-trophy-legendary");
    expect(root).toHaveAttribute("aria-hidden", "true");
    expect(svg!.children.length).toBeGreaterThan(0);

    const face = container.querySelector<HTMLElement>(".sq-player-avatar-face");
    expect(face).toHaveTextContent("T");
    // La photo garde la taille de la classe : aucune marge propre au cadre.
    expect(face!.getAttribute("style")).toBeNull();
    expect(root.getAttribute("style")).toBeNull();
    // Le carré commun des cadres (demi-côté 54) sert de viewBox.
    expect(svg).toHaveAttribute("viewBox", "-4 -4 108 108");
  });

  it("dore tous les cadres, quelle que soit leur rareté", () => {
    const { container } = render(
      <PlayerAvatar username="test" frame="frame-level-5" />,
    );
    expect(container.querySelector("svg")).toHaveClass("sq-trophy-legendary");
  });

  it("ignore un identifiant de cadre inconnu", () => {
    const { container } = render(
      <PlayerAvatar username="test" frame="frame-inconnu" />,
    );
    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector("[data-frame]")).toBeNull();
    expect(screen.getByText("T")).toBeInTheDocument();
  });
});

describe("PlayerAvatar face à un cadre inattendu", () => {
  it.each(["constructor", "toString", "__proto__"])(
    "ignore le nom de propriété héritée %s",
    (frame) => {
      const { container } = render(
        <PlayerAvatar username="test" frame={frame} />,
      );
      expect(container.querySelector("svg")).toBeNull();
      expect(screen.getByText("T")).toBeInTheDocument();
    },
  );
});
