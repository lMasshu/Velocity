import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import StravaSettingsSection from "./StravaSettingsSection";
import { apiClient } from "../../services/apiClient";

afterEach(() => vi.restoreAllMocks());

it("affiche la section et garde la connexion désactivée pendant la vérification", () => {
  vi.spyOn(apiClient, "getStravaConnection").mockReturnValue(
    new Promise(() => {}),
  );
  render(<StravaSettingsSection />);
  expect(screen.getByRole("region", { name: "Strava" })).toHaveAttribute(
    "aria-busy",
    "true",
  );
  expect(screen.getByText("Connecter Strava")).toHaveProperty("disabled", true);
});

it("garde la section visible quand le serveur n’est pas configuré", async () => {
  vi.spyOn(apiClient, "getStravaConnection").mockResolvedValue({
    available: false,
    athleteId: null,
  });
  render(<StravaSettingsSection />);

  expect(await screen.findByText("Connecter Strava")).toBeInTheDocument();
  expect(
    await screen.findByText(/pas configuré sur ce serveur/i),
  ).toBeInTheDocument();
});

it("affiche le compte lié et permet de le déconnecter", async () => {
  vi.spyOn(apiClient, "getStravaConnection").mockResolvedValue({
    available: true,
    athleteId: "123",
  });
  const disconnect = vi
    .spyOn(apiClient, "disconnectStrava")
    .mockResolvedValue();
  render(<StravaSettingsSection />);

  fireEvent.click(await screen.findByText("Déconnecter Strava"));
  expect(await screen.findByText("Connecter Strava")).toBeInTheDocument();
  expect(disconnect).toHaveBeenCalledOnce();
});
