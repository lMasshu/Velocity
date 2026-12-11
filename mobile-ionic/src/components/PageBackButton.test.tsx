import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import PageBackButton from "./PageBackButton";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("@ionic/react", async (charger) => ({
  ...(await charger<typeof import("@ionic/react")>()),
  useIonRouter: () => ({ push }),
}));

it("annonce sa destination et permet le retour au clavier", async () => {
  const utilisateur = userEvent.setup();
  render(<PageBackButton to="/amis" accessibleLabel="Retour aux amis" />);

  const bouton = screen.getByRole("button", { name: "Retour aux amis" });
  await utilisateur.tab();
  expect(bouton).toHaveFocus();
  await utilisateur.keyboard("{Enter}");
  expect(push).toHaveBeenCalledExactlyOnceWith("/amis", "back", "replace");
  // Même flèche que les Paramètres, sans le nom de la destination.
  expect(bouton.textContent).toBe("");
});

it("appelle le retour fourni au lieu de naviguer", async () => {
  const onBack = vi.fn();
  push.mockClear();
  render(<PageBackButton onBack={onBack} accessibleLabel="Retour aux duels" />);

  await userEvent.click(
    screen.getByRole("button", { name: "Retour aux duels" }),
  );
  expect(onBack).toHaveBeenCalledOnce();
  expect(push).not.toHaveBeenCalled();
});
