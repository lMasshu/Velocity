import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { deferred } from "./teamTestData";
import { useTeamResource } from "./useTeamResource";

type Load = (signal: AbortSignal) => Promise<string[]>;

function renderResource(
  load: Load,
  initialProps: { enabled: boolean; refreshKey?: unknown } = {
    enabled: true,
  },
) {
  return renderHook(
    ({ enabled, refreshKey }) => useTeamResource(load, enabled, refreshKey),
    { initialProps },
  );
}

describe("useTeamResource", () => {
  it("ne lit rien tant qu'elle est inactive, puis lit à l'activation", async () => {
    const load = vi.fn<Load>().mockResolvedValue(["Les Foulées"]);
    const { result, rerender } = renderResource(load, { enabled: false });

    expect(result.current.resource).toEqual({ status: "loading" });
    expect(load).not.toHaveBeenCalled();

    rerender({ enabled: true });
    await waitFor(() =>
      expect(result.current.resource).toEqual({
        status: "ready",
        data: ["Les Foulées"],
        reloading: false,
        error: null,
      }),
    );
    expect(load).toHaveBeenCalledOnce();
  });

  it("passe en échec, puis réessaie à la demande", async () => {
    const failure = new Error("panne");
    const load = vi
      .fn<Load>()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(["Les Foulées"]);
    const { result } = renderResource(load);

    await waitFor(() =>
      expect(result.current.resource).toEqual({
        status: "failed",
        error: failure,
      }),
    );

    act(() => result.current.reload());
    expect(result.current.resource).toEqual({ status: "loading" });
    await waitFor(() =>
      expect(result.current.resource).toMatchObject({
        status: "ready",
        data: ["Les Foulées"],
      }),
    );
  });

  it("garde la donnée pendant un rechargement, et après un rechargement en échec", async () => {
    const failure = new Error("panne");
    const load = vi
      .fn<Load>()
      .mockResolvedValueOnce(["A"])
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(["B"]);
    const { result } = renderResource(load);
    await waitFor(() =>
      expect(result.current.resource).toMatchObject({ status: "ready" }),
    );

    act(() => result.current.reload());
    expect(result.current.resource).toEqual({
      status: "ready",
      data: ["A"],
      reloading: true,
      error: null,
    });
    await waitFor(() =>
      expect(result.current.resource).toEqual({
        status: "ready",
        data: ["A"],
        reloading: false,
        error: failure,
      }),
    );

    act(() => result.current.reload());
    await waitFor(() =>
      expect(result.current.resource).toEqual({
        status: "ready",
        data: ["B"],
        reloading: false,
        error: null,
      }),
    );
  });

  it("abandonne la lecture en cours quand elle devient inactive", async () => {
    const first = deferred<string[]>();
    const load = vi
      .fn<Load>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(["Relue"]);
    const { result, rerender } = renderResource(load);
    const firstSignal = load.mock.calls[0][0];

    rerender({ enabled: false });
    expect(firstSignal.aborted).toBe(true);

    await act(async () => {
      first.resolve(["Périmée"]);
      await first.promise;
    });
    expect(result.current.resource).toEqual({ status: "loading" });

    rerender({ enabled: true });
    await waitFor(() =>
      expect(result.current.resource).toMatchObject({ data: ["Relue"] }),
    );
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("garde la réponse d'une action plutôt qu'une lecture partie avant elle", async () => {
    const reading = deferred<string[]>();
    const load = vi.fn<Load>().mockReturnValueOnce(reading.promise);
    const { result } = renderResource(load);

    act(() => result.current.setData(["Créée"]));
    expect(result.current.resource).toEqual({
      status: "ready",
      data: ["Créée"],
      reloading: false,
      error: null,
    });

    await act(async () => {
      reading.resolve(["Avant la création"]);
      await reading.promise;
    });
    expect(result.current.resource).toMatchObject({ data: ["Créée"] });
  });

  it("relit quand sa clé de rafraîchissement change", async () => {
    const load = vi
      .fn<Load>()
      .mockResolvedValueOnce(["A"])
      .mockResolvedValueOnce(["B"]);
    const { result, rerender } = renderResource(load, {
      enabled: true,
      refreshKey: 0,
    });
    await waitFor(() =>
      expect(result.current.resource).toMatchObject({ data: ["A"] }),
    );

    rerender({ enabled: true, refreshKey: 1 });
    expect(result.current.resource).toMatchObject({
      data: ["A"],
      reloading: true,
    });
    await waitFor(() =>
      expect(result.current.resource).toMatchObject({
        data: ["B"],
        reloading: false,
      }),
    );
  });
});
