import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Settings from "./Settings";
import { apiClient } from "../../services/apiClient";
import { fakeAuth, withAuth } from "../../test/authTestUtils";

const auth = fakeAuth();
// Sections chargées à l'ouverture de la page : sous la charge de toute la suite,
// le chargement dépasse parfois la seconde d'attente par défaut.
const LAZY_SECTION = { timeout: 10_000 };

function renderSettings(section: string, session = auth) {
  return render(
    <MemoryRouter
      initialEntries={[`/parametres${section ? `/${section}` : ""}`]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route
          path="/parametres/:section?"
          element={withAuth(<Settings />, session)}
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Settings page", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-palette");
    document.body.removeAttribute("data-palette");
  });

  it("presents the three interface palettes as an accessible radio group", () => {
    renderSettings("apparence");

    expect(
      screen.getByRole("heading", { name: "Apparence" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/aventure/i)).toBeNull();
    expect(screen.getByRole("heading", { name: "Thème" })).toBeInTheDocument();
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
    renderSettings("apparence");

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

  it("propose les seules palettes régionales débloquées et les applique aussitôt", async () => {
    const palette = (code: string, unlocked: boolean) => ({
      id: `palette-region-${code}`,
      slot: "palette" as const,
      name: "Palette",
      description: "Condition",
      rarity: "rare" as const,
      unlocked,
      progress: unlocked ? 1 : 0,
      target: 1,
    });
    vi.spyOn(apiClient, "getRewards").mockResolvedValue({
      rewards: [palette("53", true), palette("11", false)],
      equipped: { frame: null, banner: null },
    });
    renderSettings("apparence");

    const brittany = await screen.findByRole("radio", {
      name: /Océan breton.*Bretagne/,
    });
    expect(screen.queryByRole("radio", { name: /Zinc des toits/ })).toBeNull();

    fireEvent.click(brittany);
    expect(brittany).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("stride_color_palette")).toBe("region-53");
    expect(document.documentElement).toHaveAttribute(
      "data-palette",
      "region-53",
    );
  });

  it("propose les seuls marqueurs de carte débloqués et garde le choix sur l'appareil", async () => {
    const marker = (target: number, name: string, unlocked: boolean) => ({
      id: `marker-regions-${target}`,
      slot: "marker" as const,
      name,
      description: "Condition",
      rarity: "rare" as const,
      unlocked,
      progress: unlocked ? target : 1,
      target,
    });
    vi.spyOn(apiClient, "getRewards").mockResolvedValue({
      rewards: [
        marker(2, "Marqueur Balise", true),
        marker(5, "Marqueur Comète", false),
        // Ajouté plus tard à l'API : cette version ne sait pas le dessiner.
        marker(8, "Marqueur Futur", true),
      ],
      equipped: { frame: null, banner: null },
    });
    const equip = vi.spyOn(apiClient, "equipRewards");
    renderSettings("apparence");

    const markers = within(
      await screen.findByRole("radiogroup", { name: "Marqueur de la carte" }),
    );
    expect(markers.getByRole("radio", { name: /Par défaut/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(markers.queryByRole("radio", { name: /Comète/ })).toBeNull();
    expect(markers.queryByRole("radio", { name: /Futur/ })).toBeNull();

    fireEvent.click(markers.getByRole("radio", { name: /Marqueur Balise/ }));
    expect(
      markers.getByRole("radio", { name: /Marqueur Balise/ }),
    ).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("stride_map_marker")).toBe("balise");
    expect(equip).not.toHaveBeenCalled();
    // Un seul lien vers la vitrine pour les trois sélecteurs de récompenses.
    expect(
      screen.getAllByRole("link", { name: /Toutes les récompenses/ }),
    ).toHaveLength(1);
    expect(
      screen.getByRole("link", { name: /Toutes les récompenses/ }),
    ).toHaveAttribute("href", "/profil/recompenses");
  });

  it("présente le compte connecté et le déconnecte au clic", async () => {
    const session = fakeAuth({
      player: {
        ...auth.player!,
        googleLinked: true,
      },
    });
    renderSettings("compte", session);

    // Section chargée à l'ouverture de la page.
    const account = await screen.findByRole(
      "region",
      { name: "Compte" },
      LAZY_SECTION,
    );
    expect(account).toHaveTextContent("Lucas_Run");
    expect(account).toHaveTextContent("lucas@stridequest.dev");
    const methods = screen.getByRole("list", { name: "Moyens de connexion" });
    expect(methods).toHaveTextContent("E-mail et mot de passe");
    expect(methods).toHaveTextContent("Google");
    expect(
      screen.queryByRole("button", {
        name: /Ajouter une photo|Changer la photo/,
      }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Mon sport")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Se déconnecter/ }));

    expect(session.logout).toHaveBeenCalledOnce();
  });

  it("propose de rendre le compte public ou privé", async () => {
    renderSettings("confidentialite");
    expect(
      await screen.findByRole(
        "radiogroup",
        { name: "Visibilité du compte" },
        LAZY_SECTION,
      ),
    ).toBeInTheDocument();
  });

  it("rend les mentions légales et les droits accessibles depuis Confidentialité", async () => {
    renderSettings("confidentialite");

    expect(
      await screen.findByRole("link", { name: "Mentions légales" }),
    ).toHaveAttribute("href", "/legal.html#mentions");
    expect(
      screen.getByRole("link", { name: "Droits sur mes données" }),
    ).toHaveAttribute("href", "/privacypolicy.html#droits");
  });

  it("présente les six rubriques dans le menu des paramètres", () => {
    renderSettings("");
    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toEqual([
      "/parametres/compte",
      "/parametres/apparence",
      "/parametres/confidentialite",
      "/parametres/notifications",
      "/parametres/applications",
      "/parametres/coach",
    ]);
  });

  it("explique la disponibilité des notifications push sur le web", () => {
    renderSettings("notifications");
    expect(screen.getByText(/application Android/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Voir mes notifications" }),
    ).toHaveAttribute("href", "/notifications");
  });

  it("liste les comptes bloqués", async () => {
    vi.spyOn(apiClient, "getBlockedPlayers").mockResolvedValue([]);
    renderSettings("confidentialite");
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
});
