import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiClient } from "../services/apiClient";
import type { MessageSignal } from "../services/messageSignals";
import MessageEventsProvider from "./MessageEventsProvider";
import {
  useMessageEvents,
  useMessageFeed,
  type MessageFeedEvent,
} from "./messageEvents";

const PEER = "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71";

type Handlers = Parameters<typeof apiClient.watchMessageEvents>[1];

/** Un flux simulé : ouverture, signaux, fin ou refus pilotés par le test. */
interface FakeStream {
  signal: AbortSignal;
  handlers: Handlers;
  open: () => void;
  emit: (event: MessageSignal) => void;
  fail: (error: unknown) => void;
  /** Fin du flux par le serveur, annoncée par « : renouvellement » ou non. */
  end: (how: "renewal" | "closed") => void;
}

let streams: FakeStream[] = [];
let hidden = false;

function setHidden(value: boolean): void {
  hidden = value;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  streams = [];
  hidden = false;
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  vi.spyOn(apiClient, "watchMessageEvents").mockImplementation(
    (signal, handlers) =>
      new Promise<"renewal" | "closed">((resolve, reject) => {
        signal.addEventListener("abort", () =>
          reject(new DOMException("Abandon", "AbortError")),
        );
        streams.push({
          signal,
          handlers,
          open: () => act(() => handlers.onOpen()),
          emit: (event) => act(() => handlers.onSignal(event)),
          fail: (error) => reject(error),
          end: (how) => resolve(how),
        });
      }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "hidden");
});

function Consumer({ events }: { events: MessageFeedEvent[] }) {
  const { connected } = useMessageEvents();
  useMessageFeed((event) => events.push(event));
  return <p>{connected ? "connecté" : "coupé"}</p>;
}

function renderProvider(enabled = true) {
  const events: MessageFeedEvent[] = [];
  const view = render(
    <MessageEventsProvider enabled={enabled}>
      <Consumer events={events} />
    </MessageEventsProvider>,
  );
  return { events, view };
}

/** Laisse la promesse rejetée du flux être traitée. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("MessageEventsProvider", () => {
  it("n’ouvre rien sans session", () => {
    renderProvider(false);
    expect(apiClient.watchMessageEvents).not.toHaveBeenCalled();
  });

  it("ouvre un flux unique, annonce la connexion puis relaie les signaux", () => {
    const { events } = renderProvider();
    expect(streams).toHaveLength(1);
    expect(screen.getByText("coupé")).toBeInTheDocument();

    streams[0].open();
    streams[0].emit({ type: "conversation", peerId: PEER });

    expect(screen.getByText("connecté")).toBeInTheDocument();
    expect(events).toEqual([
      { type: "connected" },
      { type: "conversation", peerId: PEER },
    ]);
  });

  it("ferme le flux en arrière-plan et le rouvre au retour", () => {
    renderProvider();
    streams[0].open();

    setHidden(true);
    expect(streams[0].signal.aborted).toBe(true);
    expect(screen.getByText("coupé")).toBeInTheDocument();
    expect(streams).toHaveLength(1);

    setHidden(false);
    expect(streams).toHaveLength(2);
  });

  it("ferme le flux au démontage", () => {
    const { view } = renderProvider();
    view.unmount();
    expect(streams[0].signal.aborted).toBe(true);
  });

  it("se reconnecte de plus en plus lentement après des coupures", async () => {
    const { events } = renderProvider();

    for (const [index, delay] of [1_000, 2_000, 5_000, 10_000].entries()) {
      streams[index].fail(new TypeError("Failed to fetch"));
      await settle();
      await advance(delay - 1);
      expect(streams).toHaveLength(index + 1);
      await advance(1);
      expect(streams).toHaveLength(index + 2);
    }

    // Reconnexion réussie : tout relire une fois.
    streams[4].open();
    expect(events.filter((event) => event.type === "connected")).toHaveLength(
      1,
    );
  });

  it("ne réessaie pas après un 401 avant un changement de session", async () => {
    renderProvider();
    streams[0].fail(new ApiError("Session expirée.", 401));
    await settle();
    await advance(60_000);
    setHidden(true);
    setHidden(false);
    expect(streams).toHaveLength(1);

    act(() => apiClient.setAuthToken("nouveau-jeton"));
    setHidden(true);
    setHidden(false);
    expect(streams).toHaveLength(2);
  });

  it("attend 30 s après un refus 429 ou 503", async () => {
    renderProvider();
    streams[0].fail(new ApiError("Trop de flux.", 429));
    await settle();
    await advance(29_999);
    expect(streams).toHaveLength(1);
    await advance(1);
    expect(streams).toHaveLength(2);

    streams[1].fail(new ApiError("Serveur saturé.", 503));
    await settle();
    await advance(29_999);
    expect(streams).toHaveLength(2);
    await advance(1);
    expect(streams).toHaveLength(3);
  });

  it("se reconnecte aussitôt après un renouvellement, sans relecture ni coupure", async () => {
    const { events } = renderProvider();
    streams[0].open();
    expect(events).toEqual([{ type: "connected" }]);

    streams[0].end("renewal");
    await settle();
    // Nouveau flux immédiat, et l'état reste « connecté » : pas de relevé rapide.
    expect(streams).toHaveLength(2);
    expect(screen.getByText("connecté")).toBeInTheDocument();

    await advance(300);
    streams[1].open();
    expect(events).toEqual([{ type: "connected" }]);

    // La reconnexion progressive est repartie de zéro : une coupure attend 1 s.
    streams[1].fail(new TypeError("Failed to fetch"));
    await settle();
    expect(screen.getByText("coupé")).toBeInTheDocument();
    await advance(1_000);
    expect(streams).toHaveLength(3);
  });

  it("relit tout si le renouvellement a pris plus de 2 s", async () => {
    const { events } = renderProvider();
    streams[0].open();
    streams[0].end("renewal");
    await settle();
    await advance(2_500);
    streams[1].open();
    expect(events).toEqual([{ type: "connected" }, { type: "connected" }]);
  });

  it("traite une fin sans « : renouvellement » comme une coupure", async () => {
    const { events } = renderProvider();
    streams[0].open();
    streams[0].end("closed");
    await settle();
    expect(screen.getByText("coupé")).toBeInTheDocument();
    await advance(999);
    expect(streams).toHaveLength(1);
    await advance(1);
    expect(streams).toHaveLength(2);

    streams[1].end("closed");
    await settle();
    await advance(1_999);
    expect(streams).toHaveLength(2);
    await advance(1);
    expect(streams).toHaveLength(3);
    streams[2].open();
    expect(events.filter((event) => event.type === "connected")).toHaveLength(
      2,
    );
  });
});
