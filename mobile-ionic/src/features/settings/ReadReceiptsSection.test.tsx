import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../services/apiClient";
import { TEST_PLAYER } from "../../test/authTestUtils";
import ReadReceiptsSection from "./ReadReceiptsSection";

vi.mock("@ionic/react", () => ({
  IonToggle: ({
    children,
    checked,
    disabled,
    onIonChange,
  }: {
    children: string;
    checked: boolean;
    disabled: boolean;
    onIonChange: (event: { detail: { checked: boolean } }) => void;
  }) => (
    <label>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) =>
          onIonChange({ detail: { checked: event.target.checked } })
        }
      />
      {children}
    </label>
  ),
}));

const toggle = () =>
  screen.getByRole("checkbox", {
    name: "Afficher « Vu » dans les conversations",
  });

describe("Réglage « Vu » (Paramètres)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("est actif par défaut et annonce la réciprocité", () => {
    render(<ReadReceiptsSection player={TEST_PLAYER} />);

    expect(toggle()).toBeChecked();
    expect(toggle()).toBeEnabled();
    expect(
      screen.getByText(
        /tu ne vois plus quand tes amis ont lu tes messages ni quand ils écrivent, et eux non plus/,
      ),
    ).toBeInTheDocument();
  });

  it("attend la lecture du compte avant d’autoriser un changement", () => {
    render(<ReadReceiptsSection player={null} />);

    expect(toggle()).toBeDisabled();
  });

  it("coupe le « Vu » puis recharge le compte", async () => {
    const update = vi
      .spyOn(apiClient, "updateReadReceipts")
      .mockResolvedValue(false);
    const onChanged = vi.fn();
    render(<ReadReceiptsSection player={TEST_PLAYER} onChanged={onChanged} />);

    fireEvent.click(toggle());

    expect(update).toHaveBeenCalledWith(false);
    expect(
      await screen.findByText(
        "Tes amis ne voient plus quand tu lis leurs messages ni quand tu écris.",
      ),
    ).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledOnce();
    expect(toggle()).not.toBeChecked();
  });

  it("garde le réglage enregistré quand seule la relecture du compte échoue", async () => {
    vi.spyOn(apiClient, "updateReadReceipts").mockResolvedValue(false);
    const onChanged = vi.fn().mockRejectedValue(new Error("hors ligne"));
    render(<ReadReceiptsSection player={TEST_PLAYER} onChanged={onChanged} />);

    fireEvent.click(toggle());

    expect(
      await screen.findByText(
        "Tes amis ne voient plus quand tu lis leurs messages ni quand tu écris.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(toggle()).not.toBeChecked();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("suit un réglage changé depuis un autre appareil", () => {
    const view = render(<ReadReceiptsSection player={TEST_PLAYER} />);
    expect(toggle()).toBeChecked();

    view.rerender(
      <ReadReceiptsSection player={{ ...TEST_PLAYER, readReceipts: false }} />,
    );

    expect(toggle()).not.toBeChecked();
  });

  it("revient au réglage enregistré après un échec et permet de réessayer", async () => {
    const update = vi
      .spyOn(apiClient, "updateReadReceipts")
      .mockRejectedValueOnce(new Error("hors ligne"))
      .mockResolvedValueOnce(true);
    render(
      <ReadReceiptsSection player={{ ...TEST_PLAYER, readReceipts: false }} />,
    );
    expect(toggle()).not.toBeChecked();

    fireEvent.click(toggle());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Réglage non enregistré. Vérifie ta connexion.",
    );
    expect(toggle()).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(
      await screen.findByText(
        "Tes amis voient de nouveau quand tu lis leurs messages et quand tu écris.",
      ),
    ).toBeInTheDocument();
    expect(update).toHaveBeenLastCalledWith(true);
    expect(toggle()).toBeChecked();
  });
});
