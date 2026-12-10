import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AccountVisibilitySection from "./AccountVisibilitySection";
import { apiClient } from "../../services/apiClient";
import { TEST_PLAYER } from "../../test/authTestUtils";

describe("Visibilité du compte (Paramètres)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("propose public et privé, public par défaut, avec leur explication", () => {
    render(<AccountVisibilitySection player={TEST_PLAYER} />);
    expect(
      screen.getByRole("radiogroup", { name: "Visibilité du compte" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Public/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("radio", { name: /Privé/ })).toHaveTextContent(
      "on ne voit que le haut de ton profil",
    );
  });

  it("passe le compte en privé puis recharge le compte", async () => {
    const update = vi
      .spyOn(apiClient, "updateAccountVisibility")
      .mockResolvedValue({ ...TEST_PLAYER, accountVisibility: "private" });
    const onChanged = vi.fn();
    render(
      <AccountVisibilitySection player={TEST_PLAYER} onChanged={onChanged} />,
    );

    fireEvent.click(screen.getByRole("radio", { name: /Privé/ }));
    expect(update).toHaveBeenCalledWith("private");
    expect(
      await screen.findByText("Ton compte est privé."),
    ).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledOnce();
    expect(screen.getByRole("radio", { name: /Privé/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("revient au choix enregistré si l'envoi échoue et propose de réessayer", async () => {
    const update = vi
      .spyOn(apiClient, "updateAccountVisibility")
      .mockRejectedValueOnce(new Error("hors ligne"))
      .mockResolvedValueOnce({ ...TEST_PLAYER, accountVisibility: "public" });
    render(
      <AccountVisibilitySection
        player={{ ...TEST_PLAYER, accountVisibility: "private" }}
      />,
    );

    fireEvent.click(screen.getByRole("radio", { name: /Public/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Visibilité non enregistrée",
    );
    expect(screen.getByRole("radio", { name: /Privé/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(update).toHaveBeenLastCalledWith("public"));
    expect(
      await screen.findByText("Ton compte est public."),
    ).toBeInTheDocument();
  });
});
