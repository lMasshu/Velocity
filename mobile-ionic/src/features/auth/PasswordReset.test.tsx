import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AuthPage from "./AuthPage";
import { ApiError, apiClient } from "../../services/apiClient";
import { fakeAuth, withAuth } from "../../test/authTestUtils";
import { PASSWORD_RESET_PATH } from "./passwordResetLink";

const TOKEN = "A".repeat(43);
const SENT =
  "Si un compte existe pour cette adresse, un e-mail vient d’être envoyé.";

function renderPage(
  auth = fakeAuth({ status: "anonymous", player: null }),
  onLeave = vi.fn(),
) {
  render(withAuth(<AuthPage onLeavePasswordReset={onLeave} />, auth));
  return { auth, onLeave };
}

function fill(label: RegExp | string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("Mot de passe oublié", () => {
  beforeEach(() => window.history.replaceState(null, "", "/"));
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("demande un lien depuis l’écran de connexion et affiche le message du serveur", async () => {
    const request = vi
      .spyOn(apiClient, "requestPasswordReset")
      .mockResolvedValue(SENT);
    renderPage();
    fill("E-mail", "lea@example.com");
    fireEvent.click(
      screen.getByRole("button", { name: "Mot de passe oublié ?" }),
    );

    expect(
      screen.getByRole("heading", { name: "Mot de passe oublié" }),
    ).toBeInTheDocument();
    // L'adresse déjà saisie est reprise.
    expect(screen.getByLabelText("E-mail")).toHaveValue("lea@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Envoyer le lien" }));

    expect(await screen.findByRole("status")).toHaveTextContent(SENT);
    expect(request).toHaveBeenCalledExactlyOnceWith("lea@example.com");

    fireEvent.click(
      screen.getByRole("button", { name: "Retour à la connexion" }),
    );
    expect(
      screen.getByRole("heading", { name: "Se connecter" }),
    ).toBeInTheDocument();
  });

  it("valide l’adresse avant l’envoi", () => {
    const request = vi.spyOn(apiClient, "requestPasswordReset");
    renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Mot de passe oublié ?" }),
    );
    fill("E-mail", "invalide");
    fireEvent.click(screen.getByRole("button", { name: "Envoyer le lien" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Saisissez un e-mail valide.",
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("enregistre le nouveau mot de passe et revient à la connexion avec une confirmation", async () => {
    window.history.replaceState(
      null,
      "",
      `${PASSWORD_RESET_PATH}#jeton=${TOKEN}`,
    );
    const reset = vi
      .spyOn(apiClient, "resetPassword")
      .mockResolvedValue(undefined);
    const { onLeave } = renderPage();

    expect(
      screen.getByRole("heading", {
        name: "Choisir un nouveau mot de passe",
      }),
    ).toBeInTheDocument();
    // Même politique qu'à l'inscription.
    fill("Nouveau mot de passe", "court");
    fill("Confirmer le mot de passe", "court");
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer le mot de passe" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/au moins 12/);
    expect(reset).not.toHaveBeenCalled();

    fill("Nouveau mot de passe", "Trail-running-42!");
    fill("Confirmer le mot de passe", "Trail-running-43!");
    expect(screen.getByLabelText("Confirmer le mot de passe")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    fill("Confirmer le mot de passe", "Trail-running-42!");
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer le mot de passe" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Mot de passe modifié. Connectez-vous avec votre nouveau mot de passe.",
    );
    expect(reset).toHaveBeenCalledExactlyOnceWith(TOKEN, "Trail-running-42!");
    expect(
      screen.getByRole("heading", { name: "Se connecter" }),
    ).toBeInTheDocument();
    // Le jeton quitte l'adresse et l'historique.
    expect(window.location.pathname).toBe("/");
    expect(window.location.hash).toBe("");
    expect(onLeave).toHaveBeenCalled();
  });

  it("ferme la session d’un navigateur déjà connecté", async () => {
    window.history.replaceState(
      null,
      "",
      `${PASSWORD_RESET_PATH}#jeton=${TOKEN}`,
    );
    vi.spyOn(apiClient, "resetPassword").mockResolvedValue(undefined);
    const { auth } = renderPage(fakeAuth({ status: "authenticated" }));
    fill("Nouveau mot de passe", "Trail-running-42!");
    fill("Confirmer le mot de passe", "Trail-running-42!");
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer le mot de passe" }),
    );
    await waitFor(() => expect(auth.logout).toHaveBeenCalledTimes(1));
  });

  it("propose un nouveau lien quand celui-ci n’est plus valide", async () => {
    window.history.replaceState(
      null,
      "",
      `${PASSWORD_RESET_PATH}#jeton=${TOKEN}`,
    );
    vi.spyOn(apiClient, "resetPassword").mockRejectedValue(
      new ApiError(
        "Ce lien de réinitialisation n’est plus valide. Demandez-en un nouveau.",
        400,
        "INVALID_RESET_TOKEN",
      ),
    );
    renderPage();
    fill("Nouveau mot de passe", "Trail-running-42!");
    fill("Confirmer le mot de passe", "Trail-running-42!");
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer le mot de passe" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "n’est plus valide",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Demander un nouveau lien" }),
    );
    expect(
      screen.getByRole("heading", { name: "Mot de passe oublié" }),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/");
  });

  it("signale un lien incomplet sans appeler le serveur", () => {
    window.history.replaceState(null, "", PASSWORD_RESET_PATH);
    const reset = vi.spyOn(apiClient, "resetPassword");
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Ce lien de réinitialisation est incomplet.",
    );
    expect(reset).not.toHaveBeenCalled();
  });
});
