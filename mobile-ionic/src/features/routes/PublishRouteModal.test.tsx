import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PublishRouteModal from "./PublishRouteModal";
import { ApiError, apiClient } from "../../services/apiClient";
import type { TracePoint } from "../../services/traceProjection";
import type { TrackPrivacySettings } from "../../services/trackPrivacy";

// Fenêtre Ionic rendue simplement dans jsdom.
vi.mock("@ionic/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ionic/react")>();
  return {
    ...actual,
    IonModal: ({
      isOpen,
      children,
    }: {
      isOpen: boolean;
      children: ReactNode;
    }) => (isOpen ? <div role="dialog">{children}</div> : null),
  };
});

const COORDINATES: TracePoint[] = [
  [2.29, 49.89],
  [2.3, 49.9],
  [2.31, 49.89],
];
const PREVIEW: TracePoint[][] = [
  [
    [2.295, 49.895],
    [2.3, 49.9],
  ],
];
const HIDDEN_MAP: TrackPrivacySettings = {
  visibility: "owner",
  maskMeters: 200,
};

function renderModal(
  mapPrivacy: TrackPrivacySettings = HIDDEN_MAP,
  onPublished = vi.fn(),
) {
  render(
    <PublishRouteModal
      isOpen
      activityId="course-1"
      coordinates={COORDINATES}
      mapPrivacy={mapPrivacy}
      onClose={vi.fn()}
      onPublished={onPublished}
    />,
  );
  return { dialog: screen.getByRole("dialog"), onPublished };
}

const nameField = (dialog: HTMLElement) =>
  within(dialog).getByLabelText("Nom du parcours");
const submit = (dialog: HTMLElement) =>
  within(dialog).getByRole("button", { name: "Publier le parcours" });
const radius = (dialog: HTMLElement, label: string) =>
  within(dialog).getByRole("radio", { name: label });
const findPreview = (dialog: HTMLElement) =>
  within(dialog).findByRole("img", { name: /aperçu/i });

afterEach(() => vi.restoreAllMocks());

describe("publier une sortie dans la bibliothèque (#203)", () => {
  it("exige un nom de 3 à 60 caractères, espaces superflus non comptés", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue(PREVIEW);
    const { dialog } = renderModal();
    await findPreview(dialog);

    fireEvent.change(nameField(dialog), { target: { value: "  Ab   " } });
    expect(submit(dialog)).toBeDisabled();
    expect(nameField(dialog)).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByText(/2 \/ 60/)).toBeInTheDocument();

    fireEvent.change(nameField(dialog), { target: { value: "x".repeat(61) } });
    expect(submit(dialog)).toBeDisabled();

    fireEvent.change(nameField(dialog), { target: { value: "Abc" } });
    expect(submit(dialog)).toBeEnabled();
    expect(nameField(dialog)).toHaveAttribute("aria-invalid", "false");
  });

  it("bloque la saisie quand la sortie ne peut pas être publiée", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockRejectedValue(
      new ApiError(
        "Cette sortie est déjà publiée dans la bibliothèque.",
        409,
        "ROUTE_ALREADY_PUBLISHED",
      ),
    );
    const { dialog } = renderModal();

    expect(
      await within(dialog).findByText(/déjà publiée dans la bibliothèque/),
    ).toBeInTheDocument();
    expect(nameField(dialog)).toBeDisabled();
    expect(submit(dialog)).toBeDisabled();
    // Aucun rayon ne la rendrait publiable : le choix disparaît.
    expect(within(dialog).queryAllByRole("radio")).toHaveLength(0);
  });

  it("propose de réessayer l'aperçu quand le réseau manque", async () => {
    const preview = vi
      .spyOn(apiClient, "getRoutePreview")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(PREVIEW);
    const { dialog } = renderModal();

    fireEvent.click(
      await within(dialog).findByRole("button", { name: "Réessayer" }),
    );
    expect(await findPreview(dialog)).toBeInTheDocument();
    expect(preview).toHaveBeenCalledTimes(2);
  });

  it("affiche le refus du serveur et laisse corriger le nom", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue(PREVIEW);
    const publish = vi
      .spyOn(apiClient, "publishRoute")
      .mockRejectedValueOnce(
        new ApiError(
          "Tu as publié 20 parcours, le maximum : retires-en un pour en publier un autre.",
          409,
          "ROUTE_PUBLISH_LIMIT",
        ),
      );
    const { dialog, onPublished } = renderModal();
    await findPreview(dialog);

    fireEvent.change(nameField(dialog), {
      target: { value: "Boucle de la Hotoie" },
    });
    fireEvent.click(submit(dialog));

    expect(
      await within(dialog).findByText(/publié 20 parcours, le maximum/),
    ).toBeInTheDocument();
    expect(publish).toHaveBeenCalledWith(
      "course-1",
      "Boucle de la Hotoie",
      200,
    );
    expect(onPublished).not.toHaveBeenCalled();
    expect(submit(dialog)).toBeEnabled();
  });

  it("traduit une limite de débit et une erreur du serveur", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue(PREVIEW);
    vi.spyOn(apiClient, "publishRoute")
      .mockRejectedValueOnce(new ApiError("Too Many Requests", 429))
      .mockRejectedValueOnce(new ApiError("Erreur du serveur (500)", 500));
    const { dialog } = renderModal();
    await findPreview(dialog);
    fireEvent.change(nameField(dialog), {
      target: { value: "Boucle de la Hotoie" },
    });

    fireEvent.click(submit(dialog));
    expect(
      await within(dialog).findByText(/Trop de publications d’affilée/),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/Too Many/)).not.toBeInTheDocument();

    fireEvent.click(submit(dialog));
    expect(
      await within(dialog).findByText(/Publication impossible pour le moment/),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByText(/Erreur du serveur/),
    ).not.toBeInTheDocument();
  });
});

describe("distance masquée à la publication (#210, #213)", () => {
  const radioNames = (dialog: HTMLElement) =>
    within(dialog)
      .getAllByRole("radio")
      .map((radio) => radio.closest("label")?.textContent);

  it("propose seulement « Aucun » et la distance de la carte, puis publie celle-ci", async () => {
    const preview = vi
      .spyOn(apiClient, "getRoutePreview")
      .mockResolvedValue(PREVIEW);
    const publish = vi
      .spyOn(apiClient, "publishRoute")
      .mockResolvedValue("parcours-1");
    const { dialog, onPublished } = renderModal({
      visibility: "owner",
      maskMeters: 500,
    });

    await findPreview(dialog);
    expect(radioNames(dialog)).toEqual(["Aucun", "500 m"]);
    expect(radius(dialog, "500 m")).toBeChecked();
    expect(preview).toHaveBeenLastCalledWith(
      "course-1",
      500,
      expect.any(AbortSignal),
    );

    fireEvent.change(nameField(dialog), {
      target: { value: "Boucle de la Hotoie" },
    });
    fireEvent.click(submit(dialog));
    await vi.waitFor(() =>
      expect(onPublished).toHaveBeenCalledWith("parcours-1"),
    );
    expect(publish).toHaveBeenCalledWith(
      "course-1",
      "Boucle de la Hotoie",
      500,
    );
  });

  it.each([
    [0, "200 m"],
    [50, "200 m"],
    [100, "200 m"],
    [200, "200 m"],
    [1000, "1 km"],
  ] as const)(
    "masque au moins 200 m avec une carte à %i m",
    async (maskMeters, label) => {
      const preview = vi
        .spyOn(apiClient, "getRoutePreview")
        .mockResolvedValue(PREVIEW);
      const { dialog } = renderModal({ visibility: "owner", maskMeters });

      await findPreview(dialog);
      expect(radioNames(dialog)).toEqual(["Aucun", label]);
      expect(radius(dialog, label)).toBeChecked();
      expect(preview).toHaveBeenCalledTimes(1);
    },
  );

  it("n'autorise la publication qu'une fois l'aperçu du nouveau choix reçu", async () => {
    let answer: (trace: TracePoint[][]) => void = () => undefined;
    vi.spyOn(apiClient, "getRoutePreview")
      .mockResolvedValueOnce(PREVIEW)
      .mockImplementationOnce(
        () => new Promise((resolve) => (answer = resolve)),
      );
    const { dialog } = renderModal();
    await findPreview(dialog);
    fireEvent.change(nameField(dialog), {
      target: { value: "Boucle de la Hotoie" },
    });
    expect(submit(dialog)).toBeEnabled();

    fireEvent.click(radius(dialog, "Aucun"));
    // L'ancien aperçu reste affiché, mais ce n'est plus celui qui serait publié.
    expect(submit(dialog)).toBeDisabled();
    expect(within(dialog).getByRole("img", { name: /aperçu/i })).toBeVisible();

    answer([COORDINATES]);
    await vi.waitFor(() => expect(submit(dialog)).toBeEnabled());
  });

  it("propose « Aucun » quand il resterait trop peu de tracé visible", async () => {
    const preview = vi
      .spyOn(apiClient, "getRoutePreview")
      .mockRejectedValueOnce(
        new ApiError(
          "Une fois le départ et l’arrivée masqués, il resterait moins de 200 m de tracé visible. Choisis « Aucun » ci-dessus pour publier le tracé entier.",
          422,
          "ROUTE_TOO_SHORT_VISIBLE",
        ),
      )
      .mockResolvedValueOnce([COORDINATES]);
    const { dialog } = renderModal();

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      /moins de 200 m de tracé visible/,
    );
    // La fenêtre reste ouverte et utilisable : seul le bouton de publication attend.
    expect(nameField(dialog)).toBeEnabled();
    expect(submit(dialog)).toBeDisabled();
    fireEvent.change(nameField(dialog), {
      target: { value: "Ligne droite" },
    });
    expect(submit(dialog)).toBeDisabled();

    fireEvent.click(radius(dialog, "Aucun"));
    expect(preview).toHaveBeenLastCalledWith(
      "course-1",
      0,
      expect.any(AbortSignal),
    );
    await vi.waitFor(() => expect(submit(dialog)).toBeEnabled());
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("ne présélectionne jamais « Aucun », même quand la carte ne masque rien", async () => {
    const preview = vi
      .spyOn(apiClient, "getRoutePreview")
      .mockResolvedValue(PREVIEW);

    const { dialog } = renderModal({ visibility: "followers", maskMeters: 0 });
    await findPreview(dialog);

    expect(radius(dialog, "200 m")).toBeChecked();
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenLastCalledWith(
      "course-1",
      200,
      expect.any(AbortSignal),
    );
    expect(
      within(dialog).queryByText(/publié en entier/),
    ).not.toBeInTheDocument();
    // Carte montrée sans masquage : aucune seconde zone à croiser, donc pas d'écart signalé.
    expect(within(dialog).queryByText(/m cachés/)).not.toBeInTheDocument();
  });

  it("prévient que « Aucun » montre le départ à tous, abonnés ou non", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue([COORDINATES]);

    const { dialog } = renderModal({ visibility: "owner", maskMeters: 0 });
    fireEvent.click(radius(dialog, "Aucun"));
    expect(
      await within(dialog).findByText(
        "Le tracé sera publié en entier : ton départ et ton arrivée seront visibles par tous les joueurs.",
      ),
    ).toBeInTheDocument();
    // Lu avec le groupe des distances, au moment du choix.
    expect(
      within(dialog).getByRole("group", {
        name: "Masquer le départ et l'arrivée",
      }),
    ).toHaveAccessibleDescription(/publié en entier/);
  });

  it("précise « pas seulement par tes abonnés » quand la carte leur est montrée", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue([COORDINATES]);

    const { dialog } = renderModal({ visibility: "followers", maskMeters: 0 });
    fireEvent.click(radius(dialog, "Aucun"));
    expect(
      await within(dialog).findByText(
        "Le tracé sera publié en entier : ton départ et ton arrivée seront visibles par tous les joueurs, pas seulement par tes abonnés.",
      ),
    ).toBeInTheDocument();
  });

  it("explique la zone cachée et pourquoi elle suit la carte", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue(PREVIEW);
    const { dialog } = renderModal();
    await findPreview(dialog);

    expect(
      within(dialog).getByText(/entre la moitié et une fois et demie/),
    ).toBeInTheDocument();
    const rule = within(dialog).getByText(
      /tous les parcours tirés de tes sorties/,
    );
    expect(rule).toHaveTextContent(/Paramètres › Confidentialité/);
    expect(
      within(dialog).getByRole("group", {
        name: "Masquer le départ et l'arrivée",
      }),
    ).toHaveAccessibleDescription(/cachent la même zone/);
  });

  it.each([
    [{ visibility: "followers", maskMeters: 50 }, true],
    [{ visibility: "followers", maskMeters: 100 }, true],
    [{ visibility: "followers", maskMeters: 200 }, false],
    [{ visibility: "followers", maskMeters: 500 }, false],
    [{ visibility: "owner", maskMeters: 50 }, false],
  ] as const)(
    "signale la zone plus petite de la carte seulement si les abonnés la voient (%o)",
    async (map, warned) => {
      vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue(PREVIEW);
      const { dialog } = renderModal(map);
      await findPreview(dialog);

      const warning = within(dialog).queryByText(
        `Tes abonnés voient tes sorties avec ${map.maskMeters} m cachés : un abonné qui reconnaît ce parcours pourrait croiser les deux zones et situer plus précisément ton départ. Une carte à 200 m ou plus l’évite.`,
      );
      expect(warning !== null).toBe(warned);
    },
  );

  it("relit le profil après un refus de distance, puis repart de la nouvelle (#213)", async () => {
    const message =
      "Un parcours publié cache 200 m autour du départ et de l’arrivée (la distance de ta carte, 200 m au moins), ou rien avec « Aucun ». Rouvre la fenêtre de publication, ou mets à jour l’application si elle propose d’autres distances.";
    const preview = vi
      .spyOn(apiClient, "getRoutePreview")
      .mockRejectedValueOnce(new ApiError(message, 409, "ROUTE_MASK_CHANGED"))
      .mockResolvedValue(PREVIEW);
    const onMapOutdated = vi.fn().mockResolvedValue(undefined);
    // Carte réduite à 200 m depuis un autre appareil : ce profil-ci dit encore 500 m.
    const modal = (maskMeters: TrackPrivacySettings["maskMeters"]) => (
      <PublishRouteModal
        isOpen
        activityId="course-1"
        coordinates={COORDINATES}
        mapPrivacy={{ visibility: "owner", maskMeters }}
        onClose={vi.fn()}
        onPublished={vi.fn()}
        onMapOutdated={onMapOutdated}
      />
    );
    const { rerender } = render(modal(500));
    const dialog = screen.getByRole("dialog");

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
    await vi.waitFor(() => expect(onMapOutdated).toHaveBeenCalledOnce());

    // Profil relu : la fenêtre propose la nouvelle distance et relance l'aperçu.
    rerender(modal(200));
    await findPreview(dialog);
    expect(preview).toHaveBeenLastCalledWith(
      "course-1",
      200,
      expect.any(AbortSignal),
    );
    expect(radius(dialog, "200 m")).toBeChecked();
    expect(nameField(dialog)).toBeEnabled();
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    expect(onMapOutdated).toHaveBeenCalledOnce();
  });

  it("affiche le refus d'une distance à la publication et relit le profil", async () => {
    const message =
      "Un parcours publié cache 200 m autour du départ et de l’arrivée (la distance de ta carte, 200 m au moins), ou rien avec « Aucun ». Rouvre la fenêtre de publication, ou mets à jour l’application si elle propose d’autres distances.";
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue(PREVIEW);
    vi.spyOn(apiClient, "publishRoute").mockRejectedValueOnce(
      new ApiError(message, 409, "ROUTE_MASK_CHANGED"),
    );
    const onMapOutdated = vi.fn().mockResolvedValue(undefined);
    render(
      <PublishRouteModal
        isOpen
        activityId="course-1"
        coordinates={COORDINATES}
        mapPrivacy={HIDDEN_MAP}
        onClose={vi.fn()}
        onPublished={vi.fn()}
        onMapOutdated={onMapOutdated}
      />,
    );
    const dialog = screen.getByRole("dialog");
    await findPreview(dialog);

    // Le texte de l'API, et non « Publication impossible ».
    fireEvent.change(nameField(dialog), {
      target: { value: "Boucle de la Hotoie" },
    });
    fireEvent.click(submit(dialog));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
    expect(onMapOutdated).toHaveBeenCalledOnce();
  });
});
