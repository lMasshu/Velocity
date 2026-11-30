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
