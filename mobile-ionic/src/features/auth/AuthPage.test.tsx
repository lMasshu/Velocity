import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { eyeOffOutline, eyeOutline } from "ionicons/icons";
import AuthPage from "./AuthPage";
import { ApiError } from "../../services/apiClient";
import { fakeAuth, withAuth } from "../../test/authTestUtils";

function renderPage(auth = fakeAuth({ status: "anonymous", player: null })) {
  render(withAuth(<AuthPage />, auth));
  return auth;
}

function fill(label: RegExp | string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("AuthPage", () => {
  it("donne accès aux documents légaux avant la création du compte", () => {
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: "Inscription" }));

    expect(
      screen.getByText(/En continuant, vous acceptez nos/),
    ).toBeInTheDocument();

    expect(
      screen.getByRole("link", { name: "politique de confidentialité" }),
    ).toHaveAttribute("href", "/privacypolicy.html");
    expect(
      screen.getByRole("link", { name: "conditions d’utilisation" }),
    ).toHaveAttribute("href", "/legal.html#conditions");
  });

  it("validates touched fields before submission and rechecks confirmation", () => {
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: "Inscription" }));
    expect(
      screen.queryByText("Saisissez un e-mail valide."),
    ).not.toBeInTheDocument();
    fill("E-mail", "invalide");
    expect(screen.getByLabelText("E-mail")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    fill("E-mail", "valid@example.com");
    expect(screen.getByLabelText("E-mail")).not.toHaveAttribute(
      "aria-invalid",
      "true",
    );
    fill("Pseudo", "x");
    expect(screen.getByLabelText("Pseudo")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    fill("Mot de passe", "Trail-running-42!");
    fill("Confirmer le mot de passe", "Trail-running-42!");
    fill("Mot de passe", "Trail-running-43!");
    expect(screen.getByLabelText("Confirmer le mot de passe")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });
  it("propose la connexion par e-mail sans alternative Google non configurée", () => {
    renderPage();

    expect(
      screen.getByRole("heading", { name: "Se connecter" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("E-mail")).toHaveAttribute("type", "email");
    expect(screen.getByLabelText("E-mail")).toHaveAttribute(
      "autocomplete",
      "username",
    );
    expect(screen.getByLabelText("Mot de passe")).toHaveAttribute(
      "type",
      "password",
    );
    expect(screen.queryByLabelText("Pseudo")).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Utiliser un mot de passe enregistré",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Continuer avec Google" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("ou", { exact: true })).not.toBeInTheDocument();
  });

  it.each(["cancelled", "noCredential", "unavailable"])(
    "rend la main à la saisie manuelle après %s",
    async (result) => {
      renderPage({
        ...fakeAuth({ status: "anonymous", player: null }),
        loginWithStoredPassword: vi.fn().mockResolvedValue(result),
      });

      fireEvent.click(
        screen.getByRole("button", {
          name: "Utiliser un mot de passe enregistré",
        }),
      );

      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Se connecter" }),
        ).toBeEnabled(),
      );
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("présente une promesse sportive, sans vocabulaire de jeu de rôle", () => {
    renderPage();

    expect(
      screen.getByText("Chaque sortie vous fait progresser"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/quête|épique/i)).toBeNull();
  });

  it("connecte avec l'e-mail nettoyé et le mot de passe", async () => {
    const auth = renderPage();
    fill("E-mail", "  lucas@stridequest.dev ");
    fill("Mot de passe", "stride-demo-2026");

    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));

    await waitFor(() =>
      expect(auth.login).toHaveBeenCalledWith(
        "lucas@stridequest.dev",
        "stride-demo-2026",
      ),
    );
  });

  it("affiche l'erreur renvoyée par le serveur", async () => {
    const auth = renderPage(
      fakeAuth({
        status: "anonymous",
        player: null,
        login: vi
          .fn()
          .mockRejectedValue(
            new ApiError("E-mail ou mot de passe incorrect", 401),
          ),
      }),
    );
    fill("E-mail", "lucas@stridequest.dev");
    fill("Mot de passe", "faux");

    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "E-mail ou mot de passe incorrect",
    );
    expect(auth.login).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("button", { name: "Se connecter" }),
    ).not.toBeDisabled();
  });

  it("signale un serveur injoignable", async () => {
    renderPage(
      fakeAuth({
        status: "anonymous",
        player: null,
        login: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      }),
    );
    fill("E-mail", "lucas@stridequest.dev");
    fill("Mot de passe", "x");

    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Impossible de joindre le serveur/,
    );
  });

  it("inscrit un compte après validation des champs", async () => {
    const auth = renderPage();
    fireEvent.click(screen.getByRole("tab", { name: "Inscription" }));
    expect(
      screen.getByRole("heading", { name: "Créer un compte" }),
    ).toBeInTheDocument();

    fill("Pseudo", "Lea_Trail");
    fill("E-mail", "lea@example.com");
    fill("Mot de passe", "court");
    fill("Confirmer le mot de passe", "court");
    fireEvent.click(screen.getByRole("button", { name: "Créer mon compte" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/au moins 12/);

    fill("Mot de passe", "Trail-running-42!");
    fill("Confirmer le mot de passe", "Trail-running-43!");
    fireEvent.click(screen.getByRole("button", { name: "Créer mon compte" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/ne correspondent pas/);
    expect(auth.register).not.toHaveBeenCalled();

    fill("Confirmer le mot de passe", "Trail-running-42!");
    fireEvent.click(screen.getByRole("button", { name: "Créer mon compte" }));

    await waitFor(() =>
      expect(auth.register).toHaveBeenCalledWith({
        username: "Lea_Trail",
        email: "lea@example.com",
        password: "Trail-running-42!",
      }),
    );
  });

  it("affiche la jauge et la checklist dynamique de mot de passe en mode inscription", () => {
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: "Inscription" }));

    expect(
      screen.getByText(/au moins 12 caractères avec majuscule/i),
    ).toBeInTheDocument();

    fill("Mot de passe", "AlexisPv!!!2");

    expect(
      screen.getByText("Norme de sécurité (CNIL / ANSSI)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Conforme")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "5",
    );
  });

  it.each(["Connexion", "Inscription"])(
    "l’œil reflète la visibilité du mot de passe en mode %s",
    (mode) => {
      renderPage();
      if (mode === "Inscription") {
        fireEvent.click(screen.getByRole("tab", { name: mode }));
      }
      const input = screen.getByLabelText("Mot de passe");
      const toggle = screen.getByRole("button", {
        name: "Afficher le mot de passe",
      });
      const icon = () => {
        const element = toggle.querySelector<HTMLIonIconElement>("ion-icon");
        return element?.icon ?? element?.getAttribute("icon");
      };

      expect(input).toHaveAttribute("type", "password");
      expect(icon()).toBe(eyeOffOutline);

      fireEvent.click(toggle);
      expect(input).toHaveAttribute("type", "text");
      expect(icon()).toBe(eyeOutline);
      expect(toggle).toHaveAccessibleName("Masquer le mot de passe");

      fireEvent.click(toggle);
      expect(input).toHaveAttribute("type", "password");
      expect(icon()).toBe(eyeOffOutline);
      expect(toggle).toHaveAccessibleName("Afficher le mot de passe");
    },
  );

  it("remasque les deux champs après un changement de formulaire", () => {
    renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Afficher le mot de passe" }),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Inscription" }));

    expect(screen.getByLabelText("Mot de passe")).toHaveAttribute(
      "type",
      "password",
    );
    expect(screen.getByLabelText("Confirmer le mot de passe")).toHaveAttribute(
      "type",
      "password",
    );
  });

  it("lance la connexion Google depuis le logo et affiche son erreur", async () => {
    const auth = renderPage(
      fakeAuth({
        status: "anonymous",
        player: null,
        googleAvailable: true,
        loginWithGoogle: vi
          .fn()
          .mockRejectedValue(new ApiError("Connexion Google annulée.", 401)),
      }),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Continuer avec Google" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Connexion Google annulée/,
    );
    expect(auth.loginWithGoogle).toHaveBeenCalledOnce();
  });

  it("propose Google ou l’e-mail avant le formulaire d’inscription", async () => {
    const auth = renderPage(
      fakeAuth({
        status: "anonymous",
        player: null,
        googleAvailable: true,
        loginWithGoogle: vi.fn().mockResolvedValue(undefined),
      }),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Inscription" }));

    expect(screen.queryByLabelText("Pseudo")).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "S’inscrire avec Google" }),
    );
    await waitFor(() => expect(auth.loginWithGoogle).toHaveBeenCalledOnce());

    fireEvent.click(
      screen.getByRole("button", {
        name: "S’inscrire avec une adresse e-mail",
      }),
    );
    expect(screen.getByLabelText("Pseudo")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Autres options d’inscription" }),
    );
    expect(screen.queryByLabelText("Pseudo")).not.toBeInTheDocument();
  });
});
