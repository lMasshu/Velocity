import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import ActivityExportActions from "./ActivityExportActions";
import { ApiError, apiClient } from "../services/apiClient";

afterEach(() => vi.restoreAllMocks());

it("propose immédiatement le GPX pendant le chargement du statut Strava", () => {
  vi.spyOn(apiClient, "getStravaExport").mockImplementation(
    () => new Promise(() => {}),
  );
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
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
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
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

it("garde les deux boutons visibles pour une sortie sans tracé GPS", async () => {
  vi.spyOn(apiClient, "getStravaExport").mockRejectedValue(
    new ApiError("Activity has no exportable GPS track", 422),
  );
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <ActivityExportActions activityId="course-3" />
    </MemoryRouter>,
  );

  expect(await screen.findByText(/tracé GPS exportable/i)).toBeInTheDocument();
  expect(
    screen.getByText("Télécharger le GPX").closest("button"),
  ).toBeDisabled();
  expect(
    screen.getByText("Envoyer vers Strava").closest("ion-button"),
  ).toHaveProperty("disabled", true);
});

it("propose de connecter Strava quand l’envoi est indisponible", async () => {
  vi.spyOn(apiClient, "getStravaExport").mockRejectedValue(
    new ApiError("Strava indisponible.", 503),
  );
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <ActivityExportActions activityId="course-4" />
    </MemoryRouter>,
  );

  expect(
    await screen.findByRole("link", { name: /connecter strava/i }),
  ).toHaveAttribute("href", "/parametres");
});

it("envoie la course liée et présente le lien renvoyé", async () => {
  vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({ state: "ready" });
  const send = vi.spyOn(apiClient, "sendActivityToStrava").mockResolvedValue({
    state: "published",
    activityId: "456",
  });
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <ActivityExportActions activityId="course-2" />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByText("Envoyer vers Strava"));
  expect(
    await screen.findByRole("link", { name: "Voir sur Strava" }),
  ).toHaveAttribute("href", "https://www.strava.com/activities/456");
  expect(send).toHaveBeenCalledOnce();
});
