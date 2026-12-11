import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../services/apiClient";
import { fakeMessageEvents } from "../test/fakeMessageEvents";
import MessageUnreadProvider from "./MessageUnreadProvider";
import { useMessageUnread } from "./messageUnread";

const PEER = "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71";
const GROUP = "3f6d2a1b-8c4e-4b7a-9d2f-6e1c0b5a4d39";

function Badge() {
  const { unreadCount } = useMessageUnread();
  return <p>{`${unreadCount} non lus`}</p>;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function flush(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

function renderBadge(connected: boolean) {
  const feed = fakeMessageEvents();
  const getCount = vi
    .spyOn(apiClient, "getUnreadMessageCount")
    .mockResolvedValue(2);
  const ui = (isConnected: boolean) => (
    <feed.Provider connected={isConnected}>
      <MessageUnreadProvider>
        <Badge />
      </MessageUnreadProvider>
    </feed.Provider>
  );
  const view = render(ui(connected));
  return {
    feed,
    getCount,
    setConnected: (next: boolean) => view.rerender(ui(next)),
  };
}

describe("pastille Messages et flux temps réel", () => {
  it("relit le compteur à chaque signal, sauf « en train d’écrire »", async () => {
    const { feed, getCount } = renderBadge(true);
    await flush();
    expect(screen.getByText("2 non lus")).toBeInTheDocument();
    expect(getCount).toHaveBeenCalledTimes(1);

    getCount.mockResolvedValue(3);
    feed.emit({ type: "conversation", peerId: PEER });
    await flush();
    expect(getCount).toHaveBeenCalledTimes(2);
    expect(screen.getByText("3 non lus")).toBeInTheDocument();

    feed.emit({ type: "typing", peerId: PEER });
    await flush();
    expect(getCount).toHaveBeenCalledTimes(2);

    feed.emit({ type: "group", groupId: GROUP });
    feed.emit({ type: "connected" });
    await flush();
    expect(getCount).toHaveBeenCalledTimes(4);
  });

  it("regroupe une rafale de signaux en une seule relecture, sans annuler celle en cours", async () => {
    const { feed, getCount } = renderBadge(true);
    await flush();
    expect(getCount).toHaveBeenCalledTimes(1);

    let answer: (count: number) => void = () => undefined;
    getCount.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          answer = resolve;
        }),
    );
    getCount.mockResolvedValue(5);
    feed.emit({ type: "conversation", peerId: PEER });
    await flush();
    expect(getCount).toHaveBeenCalledTimes(2);
    const inFlight = getCount.mock.calls[1][0];

    feed.emit({ type: "group", groupId: GROUP });
    feed.emit({ type: "conversation", peerId: PEER });
    feed.emit({ type: "group", groupId: GROUP });
    await flush();
    expect(getCount).toHaveBeenCalledTimes(2);
    expect(inFlight?.aborted).toBe(false);

    await act(async () => {
      answer(4);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getCount).toHaveBeenCalledTimes(3);
    expect(screen.getByText("5 non lus")).toBeInTheDocument();
  });

  it("relève toutes les 5 s flux coupé, toutes les 30 s flux ouvert", async () => {
    const { getCount, setConnected } = renderBadge(false);
    await flush();
    expect(getCount).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(getCount).toHaveBeenCalledTimes(2);

    setConnected(true);
    await flush();
    const afterSwitch = getCount.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(getCount).toHaveBeenCalledTimes(afterSwitch);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(getCount).toHaveBeenCalledTimes(afterSwitch + 1);
  });
});
