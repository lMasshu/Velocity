import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../services/apiClient";
import TeamAvatar from "./TeamAvatar";

const TEAM_ID = "6f1c2a90-3b1e-4d7a-9c5e-2f8b7a1d4e60";
const AVATAR_V1 = `/api/teams/${TEAM_ID}/avatar?v=1796817600000`;
const AVATAR_V2 = `/api/teams/${TEAM_ID}/avatar?v=1797422400000`;

const createObjectURL = vi.fn<(blob: Blob) => string>();
const revokeObjectURL = vi.fn<(url: string) => void>();

beforeEach(() => {
  createObjectURL.mockReset();
  revokeObjectURL.mockReset();
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("photo d'équipe authentifiée", () => {
  it("affiche l'initiale sans lancer de téléchargement si la photo manque", () => {
    const fetchAvatar = vi.spyOn(apiClient, "fetchTeamAvatar");
    const { container } = render(
      <TeamAvatar teamId={TEAM_ID} username="Les Relais" avatarUrl={null} />,
    );

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".sq-team-avatar")).toHaveTextContent("L");
    expect(fetchAvatar).not.toHaveBeenCalled();
  });

  it("charge une photo par l'API authentifiée et libère son URL objet au démontage", async () => {
    const blob = new Blob(["image"], { type: "image/png" });
    createObjectURL.mockReturnValue("blob:team-v1");
    const fetchAvatar = vi
      .spyOn(apiClient, "fetchTeamAvatar")
      .mockResolvedValue(blob);
    const { container, unmount } = render(
      <TeamAvatar
        teamId={TEAM_ID}
        username="Les Relais"
        avatarUrl={AVATAR_V1}
        className="identity-large"
      />,
    );

    await waitFor(() =>
      expect(container.querySelector("img")).toHaveAttribute(
        "src",
        "blob:team-v1",
      ),
    );
    expect(fetchAvatar).toHaveBeenCalledExactlyOnceWith(
      TEAM_ID,
      AVATAR_V1,
      expect.any(AbortSignal),
    );
    expect(createObjectURL).toHaveBeenCalledExactlyOnceWith(blob);
    expect(container.querySelector(".sq-team-avatar")).toHaveClass(
      "identity-large",
    );

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:team-v1");
  });

  it("remplace et libère l'ancienne URL quand la version de photo change", async () => {
    const first = new Blob(["première"], { type: "image/png" });
    const second = new Blob(["seconde"], { type: "image/png" });
    createObjectURL
      .mockReturnValueOnce("blob:team-v1")
      .mockReturnValueOnce("blob:team-v2");
    vi.spyOn(apiClient, "fetchTeamAvatar")
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const props = {
      teamId: TEAM_ID,
      username: "Les Relais",
      avatarUrl: AVATAR_V1,
    };
    const view = render(<TeamAvatar {...props} />);

    await waitFor(() =>
      expect(view.container.querySelector("img")).toHaveAttribute(
        "src",
        "blob:team-v1",
      ),
    );
    view.rerender(<TeamAvatar {...props} avatarUrl={AVATAR_V2} />);
    await waitFor(() =>
      expect(view.container.querySelector("img")).toHaveAttribute(
        "src",
        "blob:team-v2",
      ),
    );
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:team-v1");

    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:team-v2");
  });

  it("revient à l'initiale quand le téléchargement échoue", async () => {
    vi.spyOn(apiClient, "fetchTeamAvatar").mockRejectedValue(
      new Error("Équipe introuvable."),
    );
    const { container } = render(
      <TeamAvatar
        teamId={TEAM_ID}
        username="Les Relais"
        avatarUrl={AVATAR_V1}
      />,
    );

    await waitFor(() => expect(container.querySelector("img")).toBeNull());
    expect(container.querySelector(".sq-team-avatar")).toHaveTextContent("L");
  });
});
