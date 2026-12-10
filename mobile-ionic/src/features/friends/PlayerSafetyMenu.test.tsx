import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PlayerSafetyMenu from "./PlayerSafetyMenu";
import { apiClient } from "../../services/apiClient";
import ToastHost from "../../components/ToastHost";

// Feuilles d'actions, alertes et fenêtres Ionic rendues simplement dans jsdom.
vi.mock("@ionic/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ionic/react")>();
  type Button = { text: string; handler?: () => void };
  const Buttons = ({
    buttons,
    onDidDismiss,
  }: {
    buttons: Button[];
    onDidDismiss: () => void;
  }) => (
    <>
      {buttons.map((button) => (
        <button
          key={button.text}
          onClick={() => {
            button.handler?.();
            onDidDismiss();
          }}
        >
          {button.text}
        </button>
      ))}
    </>
  );
  return {
    ...actual,
    IonActionSheet: (props: {
      isOpen: boolean;
      buttons: Button[];
      onDidDismiss: () => void;
    }) =>
      props.isOpen ? (
        <div role="menu">
          <Buttons {...props} />
        </div>
      ) : null,
    IonAlert: (props: {
      isOpen: boolean;
      header: string;
      message: string;
      buttons: Button[];
      onDidDismiss: () => void;
    }) =>
      props.isOpen ? (
        <div role="alertdialog" aria-label={props.header}>
          <p>{props.message}</p>
          <Buttons {...props} />
        </div>
      ) : null,
    IonModal: ({
      isOpen,
      children,
    }: {
      isOpen: boolean;
      children: ReactNode;
    }) => (isOpen ? <div role="dialog">{children}</div> : null),
  };
});

function renderMenu(onBlocked = vi.fn()) {
  render(
    <ToastHost>
      <PlayerSafetyMenu playerId="lea" username="Léa" onBlocked={onBlocked} />
    </ToastHost>,
  );
  return onBlocked;
}

describe("menu « ⋮ » du profil d'un joueur", () => {
  afterEach(() => vi.restoreAllMocks());

  it("bloque après confirmation, puis quitte le profil", async () => {
    const block = vi.spyOn(apiClient, "blockPlayer").mockResolvedValue();
    const onBlocked = renderMenu();

    fireEvent.click(screen.getByLabelText("Plus d'options pour Léa"));
    fireEvent.click(screen.getByRole("button", { name: "Bloquer" }));
    const confirm = screen.getByRole("alertdialog", { name: "Bloquer Léa ?" });
    expect(confirm).toHaveTextContent("ne pourra plus voir ton profil");
    expect(block).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Bloquer" }));
    await waitFor(() => expect(onBlocked).toHaveBeenCalledOnce());
    expect(block).toHaveBeenCalledWith("lea");
  });

  it("« Annuler » dans la confirmation ne bloque pas", () => {
    const block = vi.spyOn(apiClient, "blockPlayer").mockResolvedValue();
    renderMenu();
    fireEvent.click(screen.getByLabelText("Plus d'options pour Léa"));
    fireEvent.click(screen.getByRole("button", { name: "Bloquer" }));
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(block).not.toHaveBeenCalled();
  });

  it("signale, puis propose de bloquer le joueur", async () => {
    const report = vi.spyOn(apiClient, "reportPlayer").mockResolvedValue();
    const block = vi.spyOn(apiClient, "blockPlayer").mockResolvedValue();
    const onBlocked = renderMenu();

    fireEvent.click(screen.getByLabelText("Plus d'options pour Léa"));
    fireEvent.click(screen.getByRole("button", { name: "Signaler" }));
    fireEvent.click(screen.getByLabelText("Harcèlement"));
    fireEvent.change(screen.getByLabelText("Précisions (facultatif)"), {
      target: { value: "Messages insistants" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Envoyer le signalement" }),
    );

    const ask = await screen.findByRole("alertdialog", {
      name: "Signalement envoyé",
    });
    expect(ask).toHaveTextContent("Veux-tu aussi bloquer Léa ?");
    expect(report).toHaveBeenCalledWith(
      "lea",
      "harassment",
      "Messages insistants",
    );

    fireEvent.click(screen.getByRole("button", { name: "Bloquer" }));
    await waitFor(() => expect(onBlocked).toHaveBeenCalledOnce());
    expect(block).toHaveBeenCalledWith("lea");
  });

  it("après un signalement, « Non merci » ne bloque pas", async () => {
    vi.spyOn(apiClient, "reportPlayer").mockResolvedValue();
    const block = vi.spyOn(apiClient, "blockPlayer").mockResolvedValue();
    renderMenu();
    fireEvent.click(screen.getByLabelText("Plus d'options pour Léa"));
    fireEvent.click(screen.getByRole("button", { name: "Signaler" }));
    fireEvent.click(screen.getByLabelText("Spam ou arnaque"));
    fireEvent.click(
      screen.getByRole("button", { name: "Envoyer le signalement" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Non merci" }));
    expect(block).not.toHaveBeenCalled();
  });
});
