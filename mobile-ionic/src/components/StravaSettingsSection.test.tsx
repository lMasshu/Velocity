import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import StravaSettingsSection from "./StravaSettingsSection";
import { apiClient } from "../services/apiClient";

afterEach(() => vi.restoreAllMocks());

it("garde la section visible quand le serveur n’est pas configuré", async () => {
  vi.spyOn(apiClient, "getStravaConnection").mockResolvedValue({
    available: false,
    athleteId: null,
  });
  render(<StravaSettingsSection />);

  expect(await screen.findByText("Connecter Strava")).toBeInTheDocument();
  expect(screen.getByText(/pas configuré sur ce serveur/i)).toBeInTheDocument();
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
