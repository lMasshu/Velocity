import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../services/apiClient";
import { usePrivacyRadius } from "./usePrivacyRadius";

/** Requête envoyée à l'API, dont le test décide de l'issue. */
interface ControlledRequest {
  activityId: string;
  radius: number;
  /** Répond le rayon envoyé, ou celui donné. */
  succeed: (privacyRadiusMeters?: number) => Promise<void>;
  fail: () => Promise<void>;
}

/** Remplace l'API par des réponses tenues à la main, dans l'ordre des envois. */
function controlRequests(): ControlledRequest[] {
  const requests: ControlledRequest[] = [];

  vi.spyOn(apiClient, "updateActivityPrivacy").mockImplementation(
    (activityId, radius) =>
      new Promise((resolve, reject) => {
        requests.push({
          activityId,
          radius,
          succeed: (privacyRadiusMeters = radius) =>
            act(async () => resolve({ privacyRadiusMeters })),
          fail: () => act(async () => reject(new Error("hors ligne"))),
        });
      }),
  );

  return requests;
}

const sentRadii = (requests: ControlledRequest[]) =>
  requests.map((request) => request.radius);

describe("usePrivacyRadius", () => {
  afterEach(() => vi.restoreAllMocks());

  it("part de la valeur initiale, au repos", () => {
    controlRequests();
    const { result } = renderHook(() => usePrivacyRadius("sortie-1", 200));

    expect(result.current).toMatchObject({ value: 200, status: "idle" });
  });

  it("affiche le choix tout de suite, puis le confirme après la réponse", async () => {
    const requests = controlRequests();
    const { result } = renderHook(() => usePrivacyRadius("sortie-1", 200));

    act(() => result.current.select(500));
    expect(result.current).toMatchObject({ value: 500, status: "saving" });
    expect(requests).toMatchObject([{ activityId: "sortie-1", radius: 500 }]);

    await requests[0].succeed();
    expect(result.current).toMatchObject({ value: 500, status: "saved" });
  });

  it("n'envoie rien quand la valeur choisie est déjà affichée", () => {
    const requests = controlRequests();
    const { result } = renderHook(() => usePrivacyRadius("sortie-1", 200));

    act(() => result.current.select(200));
    expect(requests).toHaveLength(0);
    expect(result.current).toMatchObject({ value: 200, status: "idle" });

    act(() => result.current.select(500));
    act(() => result.current.select(500));
    expect(sentRadii(requests)).toEqual([500]);
  });

  it("A, B puis C choisis pendant l'envoi : envoie A, puis seulement C", async () => {
    const requests = controlRequests();
    const { result } = renderHook(() => usePrivacyRadius("sortie-1", 200));

    act(() => result.current.select(500));
    act(() => result.current.select(1000));
    act(() => result.current.select(0));
    expect(result.current).toMatchObject({ value: 0, status: "saving" });
    expect(sentRadii(requests)).toEqual([500]);

    await requests[0].succeed();
    expect(sentRadii(requests)).toEqual([500, 0]);
    expect(result.current).toMatchObject({ value: 0, status: "saving" });

    await requests[1].succeed();
    expect(result.current).toMatchObject({ value: 0, status: "saved" });
    expect(apiClient.updateActivityPrivacy).toHaveBeenCalledTimes(2);
  });

  it("revenir à la valeur en cours d'envoi ne renvoie rien", async () => {
    const requests = controlRequests();
    const { result } = renderHook(() => usePrivacyRadius("sortie-1", 200));

    act(() => result.current.select(500));
    act(() => result.current.select(1000));
    act(() => result.current.select(500));
    await requests[0].succeed();

    expect(sentRadii(requests)).toEqual([500]);
    expect(result.current).toMatchObject({ value: 500, status: "saved" });
  });

  it("revient à la dernière valeur confirmée par le serveur après un échec", async () => {
    const requests = controlRequests();
    const { result } = renderHook(() => usePrivacyRadius("sortie-1", 200));

    act(() => result.current.select(500));
    await requests[0].fail();
    expect(result.current).toMatchObject({ value: 200, status: "error" });

    act(() => result.current.select(500));
    await requests[1].succeed();
    act(() => result.current.select(1000));
    await requests[2].fail();
    expect(result.current).toMatchObject({ value: 500, status: "error" });
  });

  it("envoie quand même le dernier choix quand une requête dépassée échoue", async () => {
    const requests = controlRequests();
    const { result } = renderHook(() => usePrivacyRadius("sortie-1", 200));

    act(() => result.current.select(500));
    act(() => result.current.select(1000));
    await requests[0].fail();
    expect(sentRadii(requests)).toEqual([500, 1000]);
    expect(result.current).toMatchObject({ value: 1000, status: "saving" });

    await requests[1].succeed();
    expect(result.current).toMatchObject({ value: 1000, status: "saved" });
  });

  it("considère le réglage enregistré si le dernier choix est la valeur du serveur", async () => {
    const requests = controlRequests();
    const { result } = renderHook(() => usePrivacyRadius("sortie-1", 200));

    act(() => result.current.select(500));
    act(() => result.current.select(200));
    await requests[0].fail();

    expect(sentRadii(requests)).toEqual([500]);
    expect(result.current).toMatchObject({ value: 200, status: "saved" });
  });

  it("affiche la valeur que le serveur a enregistrée", async () => {
    const requests = controlRequests();
    const { result } = renderHook(() => usePrivacyRadius("sortie-1", 200));

    act(() => result.current.select(500));
    await requests[0].succeed(1000);

    expect(result.current).toMatchObject({ value: 1000, status: "saved" });
  });

  it("ne met plus l'état à jour après le démontage, mais envoie le dernier choix", async () => {
    const requests = controlRequests();
    const consoleError = vi.spyOn(console, "error");
    const { result, unmount } = renderHook(() =>
      usePrivacyRadius("sortie-1", 200),
    );

    act(() => result.current.select(500));
    act(() => result.current.select(1000));
    unmount();

    await requests[0].succeed();
    expect(sentRadii(requests)).toEqual([500, 1000]);
    await requests[1].fail();

    expect(sentRadii(requests)).toEqual([500, 1000]);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("repart de la valeur initiale d'une autre sortie, sans les réponses de l'ancienne", async () => {
    const requests = controlRequests();
    const { result, rerender } = renderHook(
      ({ activityId, initialValue }) =>
        usePrivacyRadius(activityId, initialValue),
      { initialProps: { activityId: "sortie-1", initialValue: 200 } },
    );

    act(() => result.current.select(500));
    rerender({ activityId: "sortie-2", initialValue: 1000 });
    expect(result.current).toMatchObject({ value: 1000, status: "idle" });

    await requests[0].succeed();
    expect(result.current).toMatchObject({ value: 1000, status: "idle" });

    act(() => result.current.select(0));
    expect(requests[1]).toMatchObject({ activityId: "sortie-2", radius: 0 });
  });

  it("revenir à une sortie déjà réglée repart de sa nouvelle valeur initiale", async () => {
    const requests = controlRequests();
    const { result, rerender } = renderHook(
      ({ activityId, initialValue }) =>
        usePrivacyRadius(activityId, initialValue),
      { initialProps: { activityId: "sortie-1", initialValue: 200 } },
    );

    act(() => result.current.select(500));
    await requests[0].succeed();
    rerender({ activityId: "sortie-2", initialValue: 1000 });
    rerender({ activityId: "sortie-1", initialValue: 100 });
    expect(result.current).toMatchObject({ value: 100, status: "idle" });

    act(() => result.current.select(500));
    expect(requests[1]).toMatchObject({ activityId: "sortie-1", radius: 500 });
  });
});
