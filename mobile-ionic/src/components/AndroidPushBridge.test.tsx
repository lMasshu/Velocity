import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import AndroidPushBridge from "./AndroidPushBridge";

const mocks = vi.hoisted(() => ({
  target: vi.fn(),
  tap: "",
  onTap: () => undefined as void,
  bindingId: "a7865ccf-c284-44a4-b371-f1c051462e41",
}));

vi.mock("../services/androidPush", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/androidPush")>()),
  isAndroidPush: () => true,
  syncPush: async () => undefined,
  nativePush: {
    setConversation: async () => undefined,
    addListener: async (name: string, listener: () => void) => {
      if (name === "tap") mocks.onTap = listener;
      return { remove: async () => undefined };
    },
    readState: async () => ({
      tap: mocks.tap,
      activeBinding: mocks.bindingId,
      consentPlayer: "player",
    }),
    acknowledge: async ({ value }: { value: string }) => {
      if (mocks.tap === value) mocks.tap = "";
    },
  },
}));
vi.mock("../services/apiClient", () => ({
  apiClient: { pushTarget: mocks.target },
  ApiError: Error,
}));

function Path() {
  const { pathname } = useLocation();
  return <p>{pathname}</p>;
}

it("traite le toucher suivant si une résolution est déjà en cours", async () => {
  const first = "e07bfa7b-7783-4896-aa01-b984588e5876";
  const second = "66fd9c72-a760-4af9-9b97-6cf4b27af761";
  const store = (eventId: string) => {
    mocks.tap = JSON.stringify({ eventId, bindingId: mocks.bindingId });
  };
  store(first);
  let resolveFirst: (target: null) => void = () => undefined;
  mocks.target
    .mockReturnValueOnce(
      new Promise<null>((resolve) => {
        resolveFirst = resolve;
      }),
    )
    .mockResolvedValueOnce({ category: "quests" });
  render(
    <MemoryRouter initialEntries={["/accueil"]}>
      <AndroidPushBridge playerId="player" />
      <Path />
    </MemoryRouter>,
  );
  await waitFor(() => expect(mocks.target).toHaveBeenCalledOnce());
  act(() => {
    store(second);
    mocks.onTap();
    resolveFirst(null);
  });
  expect(await screen.findByText("/defis")).toBeInTheDocument();
  expect(mocks.target).toHaveBeenLastCalledWith(
    second,
    expect.any(AbortSignal),
  );
  expect(mocks.tap).toBe("");
});
