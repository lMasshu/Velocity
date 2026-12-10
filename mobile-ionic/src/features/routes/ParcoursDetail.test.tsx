import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ParcoursDetail from "./ParcoursDetail";
import { ApiError, apiClient } from "../../services/apiClient";
import * as geocoding from "../../services/mapboxGeocoding";
import { setWorkoutInProgress } from "../../hooks/useWorkoutInProgress";
import type { LibraryRouteDto } from "../../services/libraryRoutes";

const ID = "8b7f6a2e-0000-4000-8000-000000000001";
const ROUTE: LibraryRouteDto = {
  id: ID,
  activityType: "bike",
  name: null,
  source: "community",
  coordinates: [
    [4.832, 45.7578],
    [4.9, 45.8],
    [5.0, 45.85],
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
        coordinates: ROUTE.coordinates,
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

  it("boucle venue de la liste : affichée tout de suite, arrivée au départ", async () => {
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
    expect(screen.getByText("Retour au départ")).toBeInTheDocument();
    expect(screen.getByText(/à 400 m de vous/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Retour aux parcours" }),
    ).toHaveAttribute("href", "/parcours?rayon=5");
    answer({ ...loop, playerCount: 5 });
    expect(await screen.findByText(/Fait par 5 personnes/)).toBeInTheDocument();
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
