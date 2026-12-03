import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IonReactRouter } from "@ionic/react-router";
import Settings from "./Settings";
import { apiClient } from "../services/apiClient";
import { fakeAuth, withAuth } from "../test/authTestUtils";

const auth = fakeAuth();
// Sections chargées à l'ouverture de la page : sous la charge de toute la suite,
// le chargement dépasse parfois la seconde d'attente par défaut.
const LAZY_SECTION = { timeout: 10_000 };

describe("Settings page", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-palette");
    document.body.removeAttribute("data-palette");
  });

  it("presents the three interface palettes as an accessible radio group", () => {
    render(
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {withAuth(<Settings />, auth)}
      </IonReactRouter>,
    );

    expect(
      screen.getByRole("heading", { name: "Paramètres" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Thème de l’interface" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radiogroup", { name: "Palette de couleurs" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Lime Frost/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(
      screen.getByRole("radio", { name: /Violet Bloom/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: /Scarlet Snow/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Retour")).toBeInTheDocument();
  });

  it("applies the selected palette immediately", () => {
    render(
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {withAuth(<Settings />, auth)}
      </IonReactRouter>,
    );

    fireEvent.click(screen.getByRole("radio", { name: /Violet Bloom/i }));

    expect(
      screen.getByRole("radio", { name: /Violet Bloom/i }),
    ).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("stride_color_palette")).toBe("violet-bloom");
    expect(document.documentElement).toHaveAttribute(
      "data-palette",
      "violet-bloom",
    );
  });

  it("présente le compte connecté et le déconnecte au clic", async () => {
    const session = fakeAuth({
      player: {
        ...auth.player!,
        googleLinked: true,
      },
    });
    render(
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {withAuth(<Settings />, session)}
      </IonReactRouter>,
    );

    // Section chargée à l'ouverture de la page.
    const account = await screen.findByRole(
      "region",
      { name: "Profil" },
      LAZY_SECTION,
    );
    expect(account).toHaveTextContent("Lucas_Run");
    expect(account).toHaveTextContent("lucas@stridequest.dev");
    const methods = screen.getByRole("list", { name: "Moyens de connexion" });
    expect(methods).toHaveTextContent("E-mail et mot de passe");
    expect(methods).toHaveTextContent("Google");
    // Le TODO est remplacé par le choix de la photo de profil.
    expect(account).not.toHaveTextContent("TODO");
    expect(
      screen.getByRole("button", { name: /Ajouter une photo/ }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Se déconnecter/ }));

    expect(session.logout).toHaveBeenCalledOnce();
  });

  it("propose de rendre le compte public ou privé", async () => {
    render(
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {withAuth(<Settings />, auth)}
      </IonReactRouter>,
    );
    expect(
      await screen.findByRole(
        "radiogroup",
        { name: "Visibilité du compte" },
        LAZY_SECTION,
      ),
    ).toBeInTheDocument();
  });

  it("liste les comptes bloqués", async () => {
    vi.spyOn(apiClient, "getBlockedPlayers").mockResolvedValue([]);
    render(
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {withAuth(<Settings />, auth)}
      </IonReactRouter>,
    );
    expect(
      await screen.findByRole(
        "heading",
        { name: "Comptes bloqués" },
        LAZY_SECTION,
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Voir les comptes bloqués" }),
    );
    expect(
      await screen.findByText("Tu n'as bloqué personne."),
    ).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it("propose de choisir son sport pratiqué", async () => {
    render(
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {withAuth(<Settings />, auth)}
      </IonReactRouter>,
    );
    expect(
      await screen.findByRole(
        "heading",
        { name: "Sport pratiqué" },
        LAZY_SECTION,
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Mon sport")).toHaveValue("");
  });
});
