import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Parcours from "./Parcours";
import { apiClient } from "../../services/apiClient";
import * as geolocation from "../../hooks/useGeolocationTracker";
import {
  announceLibraryRoutesChanged,
  type NearbyLibraryRouteDto,
} from "../../services/libraryRoutes";

vi.mock("../../hooks/useGeolocationTracker", () => ({
  useGeolocationTracker: vi.fn(),
}));

const POSITION = {
  coords: [4.832, 45.7578] as [number, number],
  latitude: 45.7578,
  longitude: 4.832,
  altitude: null,
  speed: null,
  accuracy: 8,
  timestamp: 1,
};

const gps = (
  overrides: Partial<ReturnType<typeof geolocation.useGeolocationTracker>> = {},
) =>
  vi.mocked(geolocation.useGeolocationTracker).mockReturnValue({
    position: POSITION,
    status: "tracking",
    error: null,
    resetSpeedHistory: vi.fn(),
    retry: vi.fn(),
    ...overrides,
  });

const ROUTE: NearbyLibraryRouteDto = {
  id: "8b7f6a2e-0000-4000-8000-000000000001",
  activityType: "run",
  name: null,
  source: "community",
  trace: [
    [
      [4.832, 45.7578],
      [4.838, 45.7578],
      [4.838, 45.762],
    ],
  ],
  distanceMeters: 5230,
  elevationGainMeters: 40,
  medianDurationSeconds: 1800,
  isLoop: true,
  playerCount: 12,
  completionCount: 30,
  difficulty: "medium",
  distanceFromOriginMeters: 1150,
};

function Where() {
  const location = useLocation();
  return (
    <p data-testid="where">
      {location.pathname}
      {location.search}
    </p>
  );
}

function renderList(url = "/parcours") {
  return render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      initialEntries={[url]}
    >
      <Routes>
        <Route path="/parcours" element={<Parcours />} />
        <Route path="/parcours/:routeId" element={<p>Fiche</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

beforeEach(() => gps());
afterEach(() => vi.restoreAllMocks());

describe("Bibliothèque de parcours", () => {
  it("cherche autour de ma position et affiche les parcours publiés", async () => {
    const list = vi
      .spyOn(apiClient, "getLibraryRoutes")
      .mockResolvedValue([ROUTE]);
    renderList();

    const card = await screen.findByRole("link", { name: /Boucle de 5,2 km/ });
    expect(list).toHaveBeenCalledWith(
      {
        latitude: 45.7578,
        longitude: 4.832,
        radiusKm: 10,
        sport: null,
        sort: "nearest",
      },
      expect.any(AbortSignal),
    );
    expect(
      within(card).getByRole("img", { name: "Difficulté : Moyen" }),
    ).toHaveTextContent("★★☆");
    expect(card).toHaveTextContent("Course à pied • 5,2 km • 40 m D+");
    expect(card).toHaveTextContent("Départ à 1,2 km");
    expect(card).toHaveTextContent("12 personnes");
    expect(card).toHaveAttribute("href", `/parcours/${ROUTE.id}`);
    // Le GPS s'arrête une fois la position connue.
    expect(
      vi.mocked(geolocation.useGeolocationTracker),
    ).toHaveBeenLastCalledWith(false);
  });

  it("nomme un itinéraire importé et ne prétend pas qu'il a des passages", async () => {
    const imported: NearbyLibraryRouteDto = {
      ...ROUTE,
      name: "Centre-ville – Salouël",
      source: "imported",
      playerCount: 0,
      completionCount: 0,
    };
    vi.spyOn(apiClient, "getLibraryRoutes").mockResolvedValue([imported]);
    renderList();

    const card = await screen.findByRole("link", {
      name: /Centre-ville – Salouël/,
    });
    expect(card).toHaveTextContent("Centre-ville – Salouël");
    expect(card).toHaveTextContent("Itinéraire importé");
    expect(card).not.toHaveTextContent("0 personne");
  });

  it("présente un parcours partagé sans nommer son auteur, ni compter (#203)", async () => {
    const shared: NearbyLibraryRouteDto = {
      ...ROUTE,
      name: "Boucle de la Hotoie",
      source: "published",
      playerCount: 0,
      completionCount: 0,
    };
    vi.spyOn(apiClient, "getLibraryRoutes").mockResolvedValue([
      shared,
      { ...shared, id: "autre", name: "Mon tour du lac", mine: true },
    ]);
    renderList();

    const card = await screen.findByRole("link", {
      name: /Boucle de la Hotoie/,
    });
    expect(card).toHaveTextContent("Partagé par un membre");
    expect(card).not.toHaveTextContent("personne");
    expect(
      screen.getByRole("link", { name: /Mon tour du lac/ }),
    ).toHaveTextContent("Partagé par vous");
  });

  it("se relit après une publication ou un retrait", async () => {
    const list = vi
      .spyOn(apiClient, "getLibraryRoutes")
      .mockResolvedValueOnce([ROUTE])
      .mockResolvedValueOnce([]);
    renderList();
    await screen.findByRole("link", { name: /Boucle de 5,2 km/ });

    announceLibraryRoutesChanged();

    expect(await screen.findByText(/Aucun parcours/)).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("filtre par sport et par rayon, filtres gardés dans l'URL", async () => {
    const list = vi.spyOn(apiClient, "getLibraryRoutes").mockResolvedValue([]);
    renderList();
    await screen.findByText("Aucun parcours à moins de 10 km.");

    fireEvent.change(screen.getByRole("combobox", { name: "Sport" }), {
      target: { value: "mtb" },
    });
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ sport: "mtb", radiusKm: 10 }),
        expect.any(AbortSignal),
      ),
    );
    expect(screen.getByRole("combobox", { name: "Sport" })).toHaveValue("mtb");
    fireEvent.click(
      screen.getByRole("button", { name: "25 km autour de moi" }),
    );
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ sport: "mtb", radiusKm: 25 }),
        expect.any(AbortSignal),
      ),
    );
    expect(screen.getByTestId("where")).toHaveTextContent(
      "/parcours?sport=mtb&rayon=25",
    );
    expect(
      await screen.findByText("Aucun parcours de vtt à moins de 25 km."),
    ).toBeInTheDocument();
  });

  it("trie la liste, tri gardé dans l'URL et relu au chargement", async () => {
    const list = vi.spyOn(apiClient, "getLibraryRoutes").mockResolvedValue([]);
    renderList("/parcours?tri=longest");
    const sorting = screen.getByRole("combobox", { name: "Trier par" });
    expect(sorting).toHaveValue("longest");
    expect(
      [...sorting.querySelectorAll("option")].map((o) => o.textContent),
    ).toEqual(["Plus proches", "Plus courts", "Plus longs", "Plus fréquentés"]);
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ sort: "longest" }),
        expect.any(AbortSignal),
      ),
    );

    fireEvent.change(sorting, { target: { value: "popular" } });
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ sort: "popular", radiusKm: 10 }),
        expect.any(AbortSignal),
      ),
    );
    expect(screen.getByTestId("where")).toHaveTextContent(
      "/parcours?tri=popular",
    );

    // Le tri par défaut ne s'écrit pas dans l'URL.
    fireEvent.change(sorting, { target: { value: "nearest" } });
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent(/^\/parcours$/),
    );
  });

  it("propose tous les sports enregistrables, sans la natation", () => {
    vi.spyOn(apiClient, "getLibraryRoutes").mockResolvedValue([]);
    renderList();
    const sports = screen.getByRole("combobox", { name: "Sport" });
    expect(
      [...sports.querySelectorAll("option")].map((o) => o.textContent),
    ).toEqual([
      "Tous les sports",
      "Course",
      "Trail",
      "Vélo",
      "VTT",
      "Marche",
      "Randonnée",
      "Ski de fond",
    ]);
    expect(sports).toHaveValue("");
  });

  it("état vide : explique la règle des 3 personnes et propose un rayon plus large", async () => {
    const list = vi.spyOn(apiClient, "getLibraryRoutes").mockResolvedValue([]);
    renderList("/parcours?rayon=5");
    expect(
      await screen.findByText(/dès que 3 personnes différentes/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Chercher à 10 km" }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ radiusKm: 10 }),
        expect.any(AbortSignal),
      ),
    );
  });

  it("localisation refusée : le dit et permet de réessayer", () => {
    const retry = vi.fn();
    gps({ position: null, status: "denied", retry });
    const list = vi.spyOn(apiClient, "getLibraryRoutes");
    renderList();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Autorisez la localisation",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(retry).toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it("erreur réseau : message et nouvel essai", async () => {
    const list = vi
      .spyOn(apiClient, "getLibraryRoutes")
      .mockRejectedValueOnce(new Error("Serveur indisponible"))
      .mockResolvedValueOnce([ROUTE]);
    renderList();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Serveur indisponible",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(
      await screen.findByRole("link", { name: /Boucle de 5,2 km/ }),
    ).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
  });
});
