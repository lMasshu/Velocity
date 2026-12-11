import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ParcoursDetail from "./ParcoursDetail";
import { ApiError, apiClient } from "../../services/apiClient";
import * as geocoding from "../../services/mapboxGeocoding";
import { setWorkoutInProgress } from "../../hooks/useWorkoutInProgress";
import {
  LIBRARY_ROUTES_CHANGED_EVENT,
  type LibraryRouteDto,
} from "../../services/libraryRoutes";

// Alerte Ionic rendue simplement dans jsdom.
vi.mock("@ionic/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ionic/react")>();
  type Button = { text: string; handler?: () => void };
  return {
    ...actual,
    IonAlert: (props: {
      isOpen: boolean;
      header: string;
      buttons: Button[];
      onDidDismiss: () => void;
    }) =>
      props.isOpen ? (
        <div role="alertdialog" aria-label={props.header}>
          {props.buttons.map((button) => (
            <button
              key={button.text}
              onClick={() => {
                button.handler?.();
                props.onDidDismiss();
              }}
            >
              {button.text}
            </button>
          ))}
        </div>
      ) : null,
  };
});

const ID = "8b7f6a2e-0000-4000-8000-000000000001";
const ROUTE: LibraryRouteDto = {
  id: ID,
  activityType: "bike",
  name: null,
  source: "community",
  // Deux morceaux visibles : un passage près du départ de l'auteur coupe le tracé.
  trace: [
    [
      [4.832, 45.7578],
      [4.88, 45.79],
    ],
    [
      [4.95, 45.82],
      [5.0, 45.85],
    ],
  ],
  distanceMeters: 32_400,
  elevationGainMeters: 420,
  medianDurationSeconds: 5400,
  isLoop: false,
  playerCount: 4,
  completionCount: 9,
  difficulty: "medium",
};

function Recording() {
  const location = useLocation();
  return <p data-testid="lancement">{JSON.stringify(location.state)}</p>;
}

function renderDetail(entry: string | { pathname: string; state: unknown }) {
  return render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      initialEntries={[entry]}
    >
      <Routes>
        <Route path="/parcours" element={<h1>Liste des parcours</h1>} />
        <Route path="/parcours/:routeId" element={<ParcoursDetail />} />
        <Route path="/enregistrer" element={<Recording />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.spyOn(geocoding, "reversePlaceName").mockImplementation(async ([lng]) =>
    lng < 4.9 ? "Place Bellecour, Lyon" : "Rue de la Gare, Meximieux",
  );
});
afterEach(() => {
  setWorkoutInProgress(false);
  vi.restoreAllMocks();
});

describe("Fiche d'un parcours", () => {
  it("affiche distance, dénivelé, durée, départ, arrivée et popularité", async () => {
    vi.spyOn(apiClient, "getLibraryRoute").mockResolvedValue(ROUTE);
    renderDetail(`/parcours/${ID}`);

    expect(
      await screen.findByRole("heading", { name: "Parcours de 32 km" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Difficulté : Moyen" }),
    ).toHaveTextContent("★★☆");
    expect(
      screen.getByText("Vélo • Fait par 4 personnes • 9 passages"),
    ).toBeInTheDocument();
    const stat = (label: string) =>
      screen.getByText(label).closest("div")?.querySelector("dd");
    expect(stat("Distance")).toHaveTextContent("32 km");
    expect(stat("Dénivelé positif")).toHaveTextContent("420 m");
    expect(stat("Durée habituelle")).toHaveTextContent("1 h 30");
    expect(stat("Type")).toHaveTextContent("Aller simple");
    expect(
      await screen.findByText("Place Bellecour, Lyon"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Rue de la Gare, Meximieux"),
    ).toBeInTheDocument();
    // Bouts visibles du tracé, nommés comme tels : le départ de l'auteur est masqué.
    expect(stat("Début du tracé")).toHaveTextContent("Place Bellecour, Lyon");
    expect(stat("Fin du tracé")).toHaveTextContent("Rue de la Gare, Meximieux");
    expect(
      screen.getByText(/restent masqués pour protéger son domicile/),
    ).toBeInTheDocument();
  });

  it("présente un itinéraire importé avec son nom, sans durée ni passages", async () => {
    const imported: LibraryRouteDto = {
      ...ROUTE,
      name: "Centre-ville – Salouël",
      source: "imported",
      playerCount: 0,
      completionCount: 0,
      medianDurationSeconds: 0,
    };
    vi.spyOn(apiClient, "getLibraryRoute").mockResolvedValue(imported);
    renderDetail(`/parcours/${ID}`);

    expect(
      await screen.findByRole("heading", { name: "Centre-ville – Salouël" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Vélo • Itinéraire importé d’OpenStreetMap"),
    ).toBeInTheDocument();
    const stat = (label: string) =>
      screen.getByText(label).closest("div")?.querySelector("dd");
    expect(stat("Durée habituelle")).toHaveTextContent("—");
    expect(screen.queryByText(/passage/)).not.toBeInTheDocument();
    // Itinéraire balisé : tracé entier, rien de masqué.
    expect(stat("Départ")).toBeTruthy();
    expect(stat("Arrivée")).toBeTruthy();
    expect(screen.queryByText(/restent masqués/)).not.toBeInTheDocument();
  });

  it("itinéraire importé en boucle : arrivée au départ", async () => {
    vi.spyOn(apiClient, "getLibraryRoute").mockResolvedValue({
      ...ROUTE,
      name: "Tour du lac",
      source: "imported",
      isLoop: true,
    });
    renderDetail(`/parcours/${ID}`);
    expect(await screen.findByText("Retour au départ")).toBeInTheDocument();
  });

  it("lance l'activité sur le parcours : sport, carte et tracé à suivre", async () => {
    vi.spyOn(apiClient, "getLibraryRoute").mockResolvedValue(ROUTE);
    renderDetail(`/parcours/${ID}`);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Lancer l’activité sur ce parcours",
      }),
    );
    expect(
      JSON.parse(screen.getByTestId("lancement").textContent ?? "null"),
    ).toEqual({
      autoStart: true,
      sport: "bike",
      view: "map",
      guideRoute: {
        id: ID,
        title: "Parcours de 32 km",
        pieces: ROUTE.trace,
      },
    });
  });

  it("ne lance rien pendant une sortie en cours", async () => {
    setWorkoutInProgress(true);
    vi.spyOn(apiClient, "getLibraryRoute").mockResolvedValue(ROUTE);
    renderDetail(`/parcours/${ID}`);
    const launch = await screen.findByRole("button", {
      name: "Lancer l’activité sur ce parcours",
    });
    expect(launch).toBeDisabled();
    expect(launch).toHaveAccessibleDescription(/Une sortie est déjà en cours/);
  });

  it("boucle venue de la liste : affichée tout de suite, avec la fin du tracé visible", async () => {
    let answer: (route: LibraryRouteDto) => void = () => undefined;
    vi.spyOn(apiClient, "getLibraryRoute").mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const loop = { ...ROUTE, isLoop: true, distanceFromOriginMeters: 400 };
    renderDetail({
      pathname: `/parcours/${ID}`,
      state: { from: "/parcours?rayon=5", route: loop },
    });
    expect(
      screen.getByRole("heading", { name: "Boucle de 32 km" }),
    ).toBeInTheDocument();
    // Le tracé d'une boucle masquée ne revient pas à son début : il finit ailleurs.
    expect(screen.queryByText("Retour au départ")).not.toBeInTheDocument();
    expect(
      await screen.findByText("Rue de la Gare, Meximieux"),
    ).toBeInTheDocument();
    expect(screen.getByText(/à 400 m de toi/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Retour aux parcours" }),
    ).toHaveAttribute("href", "/parcours?rayon=5");
    answer({ ...loop, playerCount: 5 });
    expect(await screen.findByText(/Fait par 5 personnes/)).toBeInTheDocument();
  });

  it("parcours partagé par un membre : son nom, sans auteur ni compteurs (#203)", async () => {
    vi.spyOn(apiClient, "getLibraryRoute").mockResolvedValue({
      ...ROUTE,
      name: "Boucle de la Hotoie",
      source: "published",
      playerCount: 0,
      completionCount: 0,
      mine: false,
    });
    renderDetail(`/parcours/${ID}`);

    expect(
      await screen.findByRole("heading", { name: "Boucle de la Hotoie" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Vélo • Partagé par un membre"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/personne|passage/)).not.toBeInTheDocument();
    // Bouts visibles nommés comme ceux d'un parcours communautaire, sans rien promettre
    // du masquage : son auteur a pu le publier en entier avec « Aucun » (#213).
    expect(screen.getByText("Début du tracé")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Le membre qui a partagé ce parcours a choisi ce qui reste masqué autour de son départ et de son arrivée.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retirer de la bibliothèque" }),
    ).not.toBeInTheDocument();
  });

  it("parcours que j'ai partagé : retrait après confirmation, retour à la liste", async () => {
    vi.spyOn(apiClient, "getLibraryRoute").mockResolvedValue({
      ...ROUTE,
      name: "Boucle de la Hotoie",
      source: "published",
      playerCount: 0,
      completionCount: 0,
      mine: true,
    });
    const remove = vi
      .spyOn(apiClient, "removeLibraryRoute")
      .mockResolvedValue(undefined);
    const changed = vi.fn();
    window.addEventListener(LIBRARY_ROUTES_CHANGED_EVENT, changed);
    try {
      renderDetail(`/parcours/${ID}`);

      expect(
        await screen.findByText("Vélo • Partagé par toi"),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "Les autres joueurs voient ce tracé masqué avec la distance de ta carte, 200 m au moins, et il suit ce réglage si tu le changes. Publié avec « Aucun », il reste entier.",
        ),
      ).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", { name: "Retirer de la bibliothèque" }),
      );
      const confirm = screen.getByRole("alertdialog", {
        name: "Retirer ce parcours de la bibliothèque ?",
      });
      fireEvent.click(within(confirm).getByRole("button", { name: "Retirer" }));

      expect(
        await screen.findByRole("heading", { name: "Liste des parcours" }),
      ).toBeInTheDocument();
      expect(remove).toHaveBeenCalledWith(ID);
      expect(changed).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener(LIBRARY_ROUTES_CHANGED_EVENT, changed);
    }
  });

  it("parcours inconnu ou non publié", async () => {
    vi.spyOn(apiClient, "getLibraryRoute").mockRejectedValue(
      new ApiError("Parcours introuvable.", 404),
    );
    renderDetail("/parcours/absent");
    expect(await screen.findByText("Parcours introuvable")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Retour aux parcours" }),
    ).toHaveAttribute("href", "/parcours");
    expect(
      screen.queryByRole("button", { name: /Lancer/ }),
    ).not.toBeInTheDocument();
  });

  it("erreur réseau : message et nouvel essai", async () => {
    const load = vi
      .spyOn(apiClient, "getLibraryRoute")
      .mockRejectedValueOnce(new Error("Serveur indisponible"))
      .mockResolvedValueOnce(ROUTE);
    renderDetail(`/parcours/${ID}`);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Serveur indisponible",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(
      await screen.findByRole("heading", { name: "Parcours de 32 km" }),
    ).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
