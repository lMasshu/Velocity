import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ActivityDetail from "./ActivityDetail";
import { apiClient, ApiError, type ActivityDto } from "../services/apiClient";
import * as outbox from "../services/workoutOutbox";
import { TEST_PLAYER, withAuth } from "../test/authTestUtils";

const ride: ActivityDto = {
  id: "velo-42",
  playerId: TEST_PLAYER.id,
  activityType: "bike",
  startedAt: "2026-11-17T08:00:00Z",
  endedAt: "2026-11-17T08:30:00Z",
  createdAt: "2026-11-17T08:30:00Z",
  durationSeconds: 1800,
  distanceMeters: 10000,
  elevationGainMeters: 40,
  coordinates: [
    [2, 49],
    [2.1, 49.1],
  ],
};

function renderPage() {
  return render(
    withAuth(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/activites/velo-42?depuis=accueil"]}
      >
        <Routes>
          <Route path="/activites/:activityId" element={<ActivityDetail />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}
beforeEach(() => {
  vi.spyOn(outbox, "getLocalActivity").mockResolvedValue(undefined);
  vi.spyOn(apiClient, "getActivity").mockResolvedValue(ride);
  vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({ state: "ready" });
});
afterEach(() => vi.restoreAllMocks());

it("charge le bon identifiant et affiche les mesures, le tracé et les exports de la sortie", async () => {
  renderPage();
  expect(
    await screen.findByRole("heading", { name: "Vélo" }),
  ).toBeInTheDocument();
  expect(apiClient.getActivity).toHaveBeenCalledWith(
    ride.id,
    expect.any(AbortSignal),
  );
  expect(screen.getByText("10 km")).toBeInTheDocument();
  expect(screen.getByText("20.0 km/h")).toBeInTheDocument();
  expect(
    screen.getByRole("img", { name: "Tracé de la sortie" }),
  ).toBeInTheDocument();
  expect(
    await screen.findByLabelText("Options d’export de la sortie"),
  ).toBeInTheDocument();
  await vi.waitFor(() =>
    expect(apiClient.getStravaExport).toHaveBeenCalledWith(
      ride.id,
      expect.any(AbortSignal),
    ),
  );
});

it("ouvre le tracé local en attente sans contacter les services distants", async () => {
  vi.mocked(outbox.getLocalActivity).mockResolvedValue({
    ...ride,
    pendingSync: true,
  });
  renderPage();
  expect(
    await screen.findByText("En attente de synchronisation"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("img", { name: "Tracé de la sortie" }),
  ).toBeInTheDocument();
  expect(apiClient.getActivity).not.toHaveBeenCalled();
  expect(apiClient.getStravaExport).not.toHaveBeenCalled();
  expect(
    screen.queryByLabelText("Options d’export de la sortie"),
  ).not.toBeInTheDocument();
});

it("ne présente pas un ancien résumé après un refus du serveur", async () => {
  vi.mocked(outbox.getLocalActivity).mockResolvedValue(ride);
  vi.mocked(apiClient.getActivity).mockRejectedValue(
    new ApiError("absente", 404),
  );
  renderPage();
  expect(await screen.findByText("Sortie introuvable")).toBeInTheDocument();
  expect(screen.queryByText("10 km")).not.toBeInTheDocument();
});

it("permet de recharger une fiche après une coupure réseau", async () => {
  vi.mocked(apiClient.getActivity).mockRejectedValueOnce(
    new TypeError("hors ligne"),
  );
  renderPage();
  fireEvent.click(await screen.findByText("Réessayer"));
  expect(await screen.findByText("10 km")).toBeInTheDocument();
});
