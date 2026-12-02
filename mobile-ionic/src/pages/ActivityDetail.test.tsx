import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import ActivityDetail from "./ActivityDetail";
import { apiClient } from "../services/apiClient";

afterEach(() => vi.restoreAllMocks());

function renderPage(activityId = "course-9") {
  return render(
    <MemoryRouter initialEntries={[`/activites/${activityId}`]}>
      <Routes>
        <Route path="/activites/:activityId" element={<ActivityDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

it("annonce les détails à venir et laisse les actions d’export en bas", async () => {
  vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({
    state: "not-linked",
  });
  renderPage();

  expect(
    screen.getByRole("heading", { name: "Détail de la sortie" }),
  ).toBeInTheDocument();
  expect(screen.getByText(/TODO/)).toBeInTheDocument();
  expect(await screen.findByText("Télécharger le GPX")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /paramètres/i })).toHaveAttribute(
    "href",
    "/parametres",
  );
});

it("transmet l’identifiant de la sortie aux actions d’export", async () => {
  const status = vi
    .spyOn(apiClient, "getStravaExport")
    .mockResolvedValue({ state: "ready" });
  renderPage("course-42");

  expect(await screen.findByText("Envoyer vers Strava")).toBeInTheDocument();
  expect(status).toHaveBeenCalledWith("course-42", expect.anything());
});
