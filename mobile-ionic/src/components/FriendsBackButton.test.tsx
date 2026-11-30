import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import FriendsBackButton from "./FriendsBackButton";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("@ionic/react", async (charger) => ({
  ...(await charger<typeof import("@ionic/react")>()),
  useIonRouter: () => ({ push }),
}));

it("annonce sa destination et permet le retour au clavier", async () => {
  const utilisateur = userEvent.setup();
  render(
    <FriendsBackButton
      to="/amis"
      label="Amis"
      accessibleLabel="Retour aux amis"
    />,
  );

  const bouton = screen.getByRole("button", { name: "Retour aux amis" });
  await utilisateur.tab();
  expect(bouton).toHaveFocus();
  await utilisateur.keyboard("{Enter}");
  expect(push).toHaveBeenCalledExactlyOnceWith("/amis", "back", "replace");
});
