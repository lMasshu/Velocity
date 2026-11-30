import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountSection from "./AccountSection";
import {
  apiClient,
  ApiError,
  type PlayerProfileDto,
} from "../services/apiClient";
import { TEST_PLAYER } from "../test/authTestUtils";

// Le canvas n'existe pas dans jsdom : la préparation de l'image est simulée.
const { prepareAvatar } = vi.hoisted(() => ({ prepareAvatar: vi.fn() }));
vi.mock("../services/avatarImage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/avatarImage")>()),
  prepareAvatar,
}));

const photo = new File(["octets"], "moi.jpg", { type: "image/jpeg" });
const withPhoto: PlayerProfileDto = {
  ...TEST_PLAYER,
  avatarUrl: "/api/players/p1/avatar?v=1",
};

function renderSection(player: PlayerProfileDto | null = TEST_PLAYER) {
  const onAvatarChanged = vi.fn(async () => undefined);
  render(
    <AccountSection
      player={player}
      onLogout={vi.fn()}
      onAvatarChanged={onAvatarChanged}
    />,
  );
  return { onAvatarChanged };
}

function chooseFile(file: File) {
  fireEvent.change(screen.getByTestId("avatar-file-input"), {
    target: { files: [file] },
  });
}

describe("AccountSection : photo de profil", () => {
  let upload: ReturnType<typeof vi.spyOn>;
  let remove: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    prepareAvatar.mockReset();
    prepareAvatar.mockResolvedValue("data:image/jpeg;base64,AAAA");
    upload = vi
      .spyOn(apiClient, "uploadAvatar")
      .mockResolvedValue("/api/players/p1/avatar?v=2");
    remove = vi.spyOn(apiClient, "deleteAvatar").mockResolvedValue();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sans photo : l'initiale et un bouton pour en ajouter une", () => {
    renderSection();
    expect(screen.getByText("L")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Ajouter une photo/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Retirer/ })).toBeNull();
  });

  it("avec photo : l'image, « Changer la photo » et « Retirer »", () => {
    const { container } = render(
      <AccountSection player={withPhoto} onLogout={vi.fn()} />,
    );
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      apiClient.resolveUrl("/api/players/p1/avatar?v=1"),
    );
    expect(
      screen.getByRole("button", { name: /Changer la photo/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retirer/ })).toBeInTheDocument();
  });

  it("choisir une image la prépare, l'envoie puis recharge le compte", async () => {
    const { onAvatarChanged } = renderSection();

    chooseFile(photo);

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Photo de profil mise à jour.",
    );
    expect(prepareAvatar).toHaveBeenCalledWith(photo);
    expect(upload).toHaveBeenCalledWith("data:image/jpeg;base64,AAAA");
    expect(onAvatarChanged).toHaveBeenCalledOnce();
  });

  it("retirer la photo revient à l'initiale", async () => {
    const { onAvatarChanged } = renderSection(withPhoto);

    fireEvent.click(screen.getByRole("button", { name: /Retirer/ }));

    await waitFor(() => expect(remove).toHaveBeenCalledOnce());
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Photo de profil retirée.",
    );
    expect(onAvatarChanged).toHaveBeenCalledOnce();
  });

  it("affiche l'erreur d'un fichier refusé, sans rien envoyer", async () => {
    const { AvatarImageError } = await import("../services/avatarImage");
    prepareAvatar.mockRejectedValue(
      new AvatarImageError("Choisis une image (JPEG, PNG ou WebP)."),
    );
    const { onAvatarChanged } = renderSection();

    chooseFile(new File(["%PDF"], "cv.pdf", { type: "application/pdf" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choisis une image (JPEG, PNG ou WebP).",
    );
    expect(upload).not.toHaveBeenCalled();
    expect(onAvatarChanged).not.toHaveBeenCalled();
  });

  it("affiche le refus du serveur", async () => {
    upload.mockRejectedValue(
      new ApiError("Image trop lourde (256 Ko maximum).", 400),
    );
    renderSection();

    chooseFile(photo);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Photo non enregistrée : Image trop lourde (256 Ko maximum).",
    );
  });
});
