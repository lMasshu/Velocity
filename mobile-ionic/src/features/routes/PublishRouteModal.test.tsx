import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PublishRouteModal from "./PublishRouteModal";
import { ApiError, apiClient } from "../../services/apiClient";
import type { TracePoint } from "../../services/traceProjection";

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

function renderModal(onPublished = vi.fn()) {
  render(
    <PublishRouteModal
      isOpen
      activityId="course-1"
      coordinates={COORDINATES}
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

afterEach(() => vi.restoreAllMocks());

describe("publier une sortie dans la bibliothèque (#203)", () => {
  it("exige un nom de 3 à 60 caractères, espaces superflus non comptés", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue(PREVIEW);
    const { dialog } = renderModal();
    await within(dialog).findByRole("img", { name: /aperçu/i });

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

  it("explique un refus de l'aperçu et bloque la saisie", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockRejectedValue(
      new ApiError(
        "Une fois le départ et l’arrivée masqués, il resterait moins de 200 m de tracé visible : cette sortie ne peut pas être publiée.",
        422,
        "ROUTE_TOO_SHORT_VISIBLE",
      ),
    );
    const { dialog } = renderModal();

    expect(
      await within(dialog).findByText(/moins de 200 m de tracé visible/),
    ).toBeInTheDocument();
    expect(nameField(dialog)).toBeDisabled();
    expect(submit(dialog)).toBeDisabled();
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
    expect(
      await within(dialog).findByRole("img", { name: /aperçu/i }),
    ).toBeInTheDocument();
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
    await within(dialog).findByRole("img", { name: /aperçu/i });

    fireEvent.change(nameField(dialog), {
      target: { value: "Boucle de la Hotoie" },
    });
    fireEvent.click(submit(dialog));

    expect(
      await within(dialog).findByText(/publié 20 parcours, le maximum/),
    ).toBeInTheDocument();
    expect(publish).toHaveBeenCalledWith("course-1", "Boucle de la Hotoie");
    expect(onPublished).not.toHaveBeenCalled();
    expect(submit(dialog)).toBeEnabled();
  });

  it("traduit une limite de débit et une erreur du serveur", async () => {
    vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue(PREVIEW);
    vi.spyOn(apiClient, "publishRoute")
      .mockRejectedValueOnce(new ApiError("Too Many Requests", 429))
      .mockRejectedValueOnce(new ApiError("Erreur du serveur (500)", 500));
    const { dialog } = renderModal();
    await within(dialog).findByRole("img", { name: /aperçu/i });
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
