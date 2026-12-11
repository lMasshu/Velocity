import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TrackPrivacySection from "./TrackPrivacySection";
import { apiClient } from "../../services/apiClient";
import { TEST_PLAYER } from "../../test/authTestUtils";

const SHARED_PLAYER = {
  ...TEST_PLAYER,
  trackVisibility: "followers" as const,
  trackMaskMeters: 200,
};

const radiusGroup = () =>
  screen.queryByRole("group", { name: "Masquer le départ et l'arrivée" });

describe("Carte de tes sorties (Paramètres)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("garde la carte pour le joueur seul par défaut, avec la distance de la bibliothèque (#213)", () => {
    render(<TrackPrivacySection player={TEST_PLAYER} />);

    expect(
      screen.getByRole("radiogroup", { name: "Carte de tes sorties" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: /Moi seulement/ }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("radio", { name: /Mes abonnés/ }),
    ).toHaveTextContent("ce que tu caches autour de ton départ");
    // Carte cachée : la distance vaut encore pour les parcours de la bibliothèque, sans
    // aide ni avertissement sur les abonnés.
    expect(radiusGroup()).toHaveAccessibleDescription(
      "Les parcours que tes sorties ajoutent à la bibliothèque, et ceux que tu y publies, cachent cette distance autour de ton départ et de ton arrivée, 200 m au moins.",
    );
    expect(screen.getByRole("radio", { name: "200 m" })).toBeChecked();
  });

  it("règle la distance de la bibliothèque sans montrer la carte (#213)", async () => {
    const update = vi
      .spyOn(apiClient, "updateTrackPrivacy")
      .mockImplementation(async (settings) => settings);
    render(
      <TrackPrivacySection player={{ ...TEST_PLAYER, trackMaskMeters: 0 }} />,
    );

    // « Aucun » ne montre rien à personne quand la carte est cachée : pas d'avertissement.
    expect(screen.queryByText(/Sans masquage/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "500 m" }));
    expect(update).toHaveBeenLastCalledWith({
      visibility: "owner",
      maskMeters: 500,
    });
    expect(await screen.findByText("Réglage enregistré.")).toBeInTheDocument();
  });

  it("montre la carte aux abonnés, puis règle la distance et relit le compte", async () => {
    const update = vi
      .spyOn(apiClient, "updateTrackPrivacy")
      .mockImplementation(async (settings) => settings);
    const onChanged = vi.fn();
    render(<TrackPrivacySection player={TEST_PLAYER} onChanged={onChanged} />);

    fireEvent.click(screen.getByRole("radio", { name: /Mes abonnés/ }));
    expect(update).toHaveBeenLastCalledWith({
      visibility: "followers",
      maskMeters: 200,
    });
    expect(screen.getByRole("status")).toHaveTextContent("Enregistrement…");
    expect(await screen.findByText("Réglage enregistré.")).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("radio", { name: "500 m" }));
    expect(update).toHaveBeenLastCalledWith({
      visibility: "followers",
      maskMeters: 500,
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("radio", { name: "500 m" })).toBeChecked();
  });

  it("part du réglage du compte et peut recacher la carte", async () => {
    const update = vi
      .spyOn(apiClient, "updateTrackPrivacy")
      .mockImplementation(async (settings) => settings);
    render(
      <TrackPrivacySection
        player={{ ...SHARED_PLAYER, trackMaskMeters: 1000 }}
      />,
    );

    expect(screen.getByRole("radio", { name: "1 km" })).toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: /Moi seulement/ }));
    expect(update).toHaveBeenCalledWith({
      visibility: "owner",
      maskMeters: 1000,
    });
    expect(screen.getByRole("radio", { name: "1 km" })).toBeChecked();
    expect(radiusGroup()).not.toHaveAccessibleDescription(/Tes abonnés/);
    expect(await screen.findByText("Réglage enregistré.")).toBeInTheDocument();
  });

  it("avertit quand rien n'est masqué", () => {
    render(
      <TrackPrivacySection player={{ ...SHARED_PLAYER, trackMaskMeters: 0 }} />,
    );

    expect(
      screen.getByText(/Sans masquage, tes abonnés voient aussi ton départ/),
    ).toBeInTheDocument();
  });

  it("revient au réglage enregistré et signale l'échec", async () => {
    vi.spyOn(apiClient, "updateTrackPrivacy").mockRejectedValue(
      new Error("hors ligne"),
    );
    const onChanged = vi.fn();
    render(
      <TrackPrivacySection player={SHARED_PLAYER} onChanged={onChanged} />,
    );

    fireEvent.click(screen.getByRole("radio", { name: "500 m" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Le réglage n'a pas pu être enregistré.",
    );
    expect(screen.getByRole("radio", { name: "200 m" })).toBeChecked();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("reste indisponible tant que le compte n'est pas chargé", () => {
    render(<TrackPrivacySection player={null} />);

    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toBeDisabled();
    }
  });
});
