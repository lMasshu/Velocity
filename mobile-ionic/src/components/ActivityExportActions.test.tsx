import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import ActivityExportActions from "./ActivityExportActions";
import { apiClient } from "../services/apiClient";

afterEach(() => vi.restoreAllMocks());

it("propose immédiatement le GPX pendant le chargement du statut Strava", () => {
  vi.spyOn(apiClient, "getStravaExport").mockImplementation(
    () => new Promise(() => {}),
  );
  render(
    <MemoryRouter>
      <ActivityExportActions activityId="course-1" />
    </MemoryRouter>,
  );
  expect(screen.getByText("Télécharger le GPX")).toBeInTheDocument();
});

it("propose le GPX et renvoie vers les paramètres sans compte Strava lié", async () => {
  vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({
    state: "not-linked",
  });
  const download = vi
    .spyOn(apiClient, "downloadActivityGpx")
    .mockRejectedValue(new Error());
  render(
    <MemoryRouter>
      <ActivityExportActions activityId="course-1" />
    </MemoryRouter>,
  );

  expect(
    await screen.findByRole("link", { name: /paramètres/i }),
  ).toHaveAttribute("href", "/parametres");
  fireEvent.click(screen.getByText("Télécharger le GPX"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Impossible de télécharger le GPX",
  );
  expect(download).toHaveBeenCalledWith("course-1");
});

it("envoie la course liée et présente le lien renvoyé", async () => {
  vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({ state: "ready" });
  const send = vi.spyOn(apiClient, "sendActivityToStrava").mockResolvedValue({
    state: "published",
    activityId: "456",
  });
  render(
    <MemoryRouter>
      <ActivityExportActions activityId="course-2" />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByText("Envoyer vers Strava"));
  expect(
    await screen.findByRole("link", { name: "Voir sur Strava" }),
  ).toHaveAttribute("href", "https://www.strava.com/activities/456");
  expect(send).toHaveBeenCalledOnce();
});
