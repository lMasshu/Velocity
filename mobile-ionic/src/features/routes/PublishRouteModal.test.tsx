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
          "Vous avez publié 20 parcours, le maximum : retirez-en un pour en publier un autre.",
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

describe("distance masquée choisie à la publication (#210)", () => {
  it("présélectionne le rayon de la carte, même cachée, et publie le rayon choisi", async () => {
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
    expect(radius(dialog, "500 m")).toBeChecked();
    expect(preview).toHaveBeenLastCalledWith(
      "course-1",
      500,
      expect.any(AbortSignal),
    );

    fireEvent.click(radius(dialog, "100 m"));
    expect(preview).toHaveBeenLastCalledWith(
      "course-1",
      100,
      expect.any(AbortSignal),
    );
    fireEvent.change(nameField(dialog), {
      target: { value: "Boucle de la Hotoie" },
    });
    await vi.waitFor(() => expect(submit(dialog)).toBeEnabled());
    fireEvent.click(submit(dialog));

    await vi.waitFor(() =>
      expect(onPublished).toHaveBeenCalledWith("parcours-1"),
    );
    expect(publish).toHaveBeenCalledWith(
      "course-1",
      "Boucle de la Hotoie",
      100,
    );
  });

  it("n'autorise la publication qu'une fois l'aperçu du nouveau rayon reçu", async () => {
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

    fireEvent.click(radius(dialog, "1 km"));
    // L'ancien aperçu reste affiché, mais ce n'est plus celui qui serait publié.
    expect(submit(dialog)).toBeDisabled();
    expect(within(dialog).getByRole("img", { name: /aperçu/i })).toBeVisible();

    answer(PREVIEW);
    await vi.waitFor(() => expect(submit(dialog)).toBeEnabled());
  });

  it("propose un rayon plus petit quand il resterait trop peu de tracé visible", async () => {
    const preview = vi
      .spyOn(apiClient, "getRoutePreview")
      .mockRejectedValueOnce(
        new ApiError(
          "Avec cette distance masquée, il resterait moins de 200 m de tracé visible. Choisissez une distance plus petite ci-dessus, ou « Aucun » pour publier le tracé entier.",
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
    // Carte montrée sans masquage : aucun second disque à croiser, donc pas d'écart signalé.
    expect(
      within(dialog).queryByText(/diffère de celui de votre carte/),
    ).not.toBeInTheDocument();
  });

  it("prévient que « Aucun » montre le départ à tous, abonnés ou non", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue([COORDINATES]);

    const { dialog } = renderModal({ visibility: "owner", maskMeters: 0 });
    fireEvent.click(radius(dialog, "Aucun"));
    expect(
      await within(dialog).findByText(
        "Le tracé sera publié en entier : votre départ et votre arrivée seront visibles par tous les joueurs.",
      ),
    ).toBeInTheDocument();
    // Lu avec le groupe des distances, au moment du choix.
    expect(
      within(dialog).getByRole("group", {
        name: "Masquer le départ et l'arrivée",
      }),
    ).toHaveAccessibleDescription(/publié en entier/);
  });

  it("précise « pas seulement par vos abonnés » quand la carte leur est montrée", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue([COORDINATES]);

    const { dialog } = renderModal({ visibility: "followers", maskMeters: 0 });
    fireEvent.click(radius(dialog, "Aucun"));
    expect(
      await within(dialog).findByText(
        "Le tracé sera publié en entier : votre départ et votre arrivée seront visibles par tous les joueurs, pas seulement par vos abonnés.",
      ),
    ).toBeInTheDocument();
  });

  it("explique la zone cachée et prévient qu'à 50 m elle protège peu", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue(PREVIEW);
    const { dialog } = renderModal();
    await findPreview(dialog);

    expect(
      within(dialog).getByText(/entre la moitié et une fois et demie/),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/À 50 m/)).not.toBeInTheDocument();

    fireEvent.click(radius(dialog, "50 m"));
    expect(
      await within(dialog).findByText(
        "À 50 m, la zone cachée est petite : votre départ se devine à quelques dizaines de mètres près.",
      ),
    ).toBeInTheDocument();
  });

  it("signale un rayon différent de celui de la carte, seulement si les abonnés la voient", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue(PREVIEW);
    const shown = renderModal({ visibility: "followers", maskMeters: 200 });
    await findPreview(shown.dialog);
    expect(
      within(shown.dialog).queryByText(/diffère de celui de votre carte/),
    ).not.toBeInTheDocument();

    fireEvent.click(radius(shown.dialog, "500 m"));
    expect(
      await within(shown.dialog).findByText(/diffère de celui de votre carte/),
    ).toBeInTheDocument();
  });

  it("ne signale aucun écart quand la carte est cachée aux abonnés", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue(PREVIEW);
    const { dialog } = renderModal(HIDDEN_MAP);
    await findPreview(dialog);

    fireEvent.click(radius(dialog, "500 m"));
    await findPreview(dialog);
    expect(
      within(dialog).queryByText(/diffère de celui de votre carte/),
    ).not.toBeInTheDocument();
  });
});
