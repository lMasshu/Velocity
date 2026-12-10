import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../services/apiClient";
import {
  TRACK_PRIVACY_CHANGED_EVENT,
  type TrackMaskMeters,
  type TrackPrivacySettings,
} from "../../services/trackPrivacy";
import { useTrackPrivacy } from "./useTrackPrivacy";

/** Requête envoyée à l'API, dont le test décide de l'issue. */
interface ControlledRequest {
  settings: TrackPrivacySettings;
  /** Répond le réglage envoyé, ou celui donné. */
  succeed: (saved?: TrackPrivacySettings) => Promise<void>;
  fail: () => Promise<void>;
}

/** Remplace l'API par des réponses tenues à la main, dans l'ordre des envois. */
function controlRequests(): ControlledRequest[] {
  const requests: ControlledRequest[] = [];

  vi.spyOn(apiClient, "updateTrackPrivacy").mockImplementation(
    (settings) =>
      new Promise((resolve, reject) => {
        requests.push({
          settings,
          succeed: (saved = settings) => act(async () => resolve(saved)),
          fail: () => act(async () => reject(new Error("hors ligne"))),
        });
      }),
  );

  return requests;
}

const shown = (maskMeters: TrackMaskMeters): TrackPrivacySettings => ({
  visibility: "followers",
  maskMeters,
});
const HIDDEN: TrackPrivacySettings = { visibility: "owner", maskMeters: 200 };

const sentRadii = (requests: ControlledRequest[]) =>
  requests.map((request) => request.settings.maskMeters);

describe("useTrackPrivacy", () => {
  afterEach(() => vi.restoreAllMocks());

  it("part du réglage initial, au repos", () => {
    controlRequests();
    const { result } = renderHook(() => useTrackPrivacy(HIDDEN));

    expect(result.current).toMatchObject({ value: HIDDEN, status: "idle" });
  });

  it("affiche le choix tout de suite, puis le confirme après la réponse", async () => {
    const requests = controlRequests();
    const onSaved = vi.fn();
    const { result } = renderHook(() => useTrackPrivacy(HIDDEN, onSaved));

    act(() => result.current.select(shown(200)));
    expect(result.current).toMatchObject({
      value: shown(200),
      status: "saving",
    });
    expect(requests).toMatchObject([{ settings: shown(200) }]);
    expect(onSaved).not.toHaveBeenCalled();

    await requests[0].succeed();
    expect(result.current).toMatchObject({
      value: shown(200),
      status: "saved",
    });
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("n'envoie rien quand le réglage choisi est déjà affiché", () => {
    const requests = controlRequests();
    const { result } = renderHook(() => useTrackPrivacy(shown(200)));

    act(() => result.current.select(shown(200)));
    expect(requests).toHaveLength(0);
    expect(result.current).toMatchObject({ value: shown(200), status: "idle" });

    act(() => result.current.select(shown(500)));
    act(() => result.current.select(shown(500)));
    expect(sentRadii(requests)).toEqual([500]);
  });

  it("A, B puis C choisis pendant l'envoi : envoie A, puis seulement C", async () => {
    const requests = controlRequests();
    const onSaved = vi.fn();
    const { result } = renderHook(() => useTrackPrivacy(shown(200), onSaved));

    act(() => result.current.select(shown(500)));
    act(() => result.current.select(shown(1000)));
    act(() => result.current.select(shown(0)));
    expect(result.current).toMatchObject({ value: shown(0), status: "saving" });
    expect(sentRadii(requests)).toEqual([500]);

    await requests[0].succeed();
    expect(sentRadii(requests)).toEqual([500, 0]);
    expect(result.current).toMatchObject({ value: shown(0), status: "saving" });
    expect(onSaved).not.toHaveBeenCalled();

    await requests[1].succeed();
    expect(result.current).toMatchObject({ value: shown(0), status: "saved" });
    expect(apiClient.updateTrackPrivacy).toHaveBeenCalledTimes(2);
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("revenir au réglage en cours d'envoi ne renvoie rien", async () => {
    const requests = controlRequests();
    const { result } = renderHook(() => useTrackPrivacy(shown(200)));

    act(() => result.current.select(shown(500)));
    act(() => result.current.select(shown(1000)));
    act(() => result.current.select(shown(500)));
    await requests[0].succeed();

    expect(sentRadii(requests)).toEqual([500]);
    expect(result.current).toMatchObject({
      value: shown(500),
      status: "saved",
    });
  });

  it("annonce chaque réglage enregistré, pour que le détail des sorties se relise", async () => {
    const requests = controlRequests();
    const changed = vi.fn();
    window.addEventListener(TRACK_PRIVACY_CHANGED_EVENT, changed);
    const { result } = renderHook(() => useTrackPrivacy(shown(200)));

    act(() => result.current.select(shown(1000)));
    await requests[0].fail();
    expect(changed).not.toHaveBeenCalled();

    act(() => result.current.select(shown(1000)));
    act(() => result.current.select(shown(500)));
    await requests[1].succeed();
    expect(changed).toHaveBeenCalledOnce();
    await requests[2].fail();
    expect(changed).toHaveBeenCalledOnce();

    window.removeEventListener(TRACK_PRIVACY_CHANGED_EVENT, changed);
  });

  it("revient au dernier réglage confirmé par le serveur après un échec", async () => {
    const requests = controlRequests();
    const onSaved = vi.fn();
    const { result } = renderHook(() => useTrackPrivacy(HIDDEN, onSaved));

    act(() => result.current.select(shown(200)));
    await requests[0].fail();
    expect(result.current).toMatchObject({ value: HIDDEN, status: "error" });
    expect(onSaved).not.toHaveBeenCalled();

    act(() => result.current.select(shown(500)));
    await requests[1].succeed();
    act(() => result.current.select(HIDDEN));
    await requests[2].fail();
    expect(result.current).toMatchObject({
      value: shown(500),
      status: "error",
    });
  });

  it("envoie quand même le dernier choix quand une requête dépassée échoue", async () => {
    const requests = controlRequests();
    const { result } = renderHook(() => useTrackPrivacy(shown(200)));

    act(() => result.current.select(shown(500)));
    act(() => result.current.select(shown(1000)));
    await requests[0].fail();
    expect(sentRadii(requests)).toEqual([500, 1000]);
    expect(result.current).toMatchObject({
      value: shown(1000),
      status: "saving",
    });

    await requests[1].succeed();
    expect(result.current).toMatchObject({
      value: shown(1000),
      status: "saved",
    });
  });

  it("considère le réglage enregistré si le dernier choix est celui du serveur", async () => {
    const requests = controlRequests();
    const { result } = renderHook(() => useTrackPrivacy(shown(200)));

    act(() => result.current.select(shown(500)));
    act(() => result.current.select(shown(200)));
    await requests[0].fail();

    expect(sentRadii(requests)).toEqual([500]);
    expect(result.current).toMatchObject({
      value: shown(200),
      status: "saved",
    });
  });

  it("affiche le réglage que le serveur a enregistré", async () => {
    const requests = controlRequests();
    const { result } = renderHook(() => useTrackPrivacy(HIDDEN));

    act(() => result.current.select(shown(500)));
    await requests[0].succeed(shown(1000));

    expect(result.current).toMatchObject({
      value: shown(1000),
      status: "saved",
    });
  });

  it("reprend le réglage du profil relu, hors envoi, et en part pour le choix suivant", () => {
    const requests = controlRequests();
    const { result, rerender } = renderHook(
      ({ saved }) => useTrackPrivacy(saved),
      { initialProps: { saved: HIDDEN } },
    );

    // Profil en cache au démarrage, puis profil du serveur : la carte est montrée à 500 m.
    rerender({ saved: shown(500) });
    expect(result.current).toMatchObject({
      value: shown(500),
      status: "idle",
    });

    act(() => result.current.select(HIDDEN));
    expect(requests).toMatchObject([{ settings: HIDDEN }]);
    act(() => result.current.select(shown(500)));
    expect(result.current.value).toEqual(shown(500));
  });

  it("ne reprend pas le profil pendant un envoi : sa réponse fait foi", async () => {
    const requests = controlRequests();
    const { result, rerender } = renderHook(
      ({ saved }) => useTrackPrivacy(saved),
      { initialProps: { saved: HIDDEN } },
    );

    act(() => result.current.select(shown(200)));
    rerender({ saved: shown(1000) });
    expect(result.current).toMatchObject({
      value: shown(200),
      status: "saving",
    });

    await requests[0].succeed();
    expect(result.current).toMatchObject({
      value: shown(200),
      status: "saved",
    });
  });

  it("ignore l'échec de la relecture du profil après l'enregistrement", async () => {
    const requests = controlRequests();
    const onSaved = vi.fn().mockRejectedValue(new Error("hors ligne"));
    const { result } = renderHook(() => useTrackPrivacy(HIDDEN, onSaved));

    act(() => result.current.select(shown(200)));
    await requests[0].succeed();

    expect(onSaved).toHaveBeenCalledOnce();
    expect(result.current).toMatchObject({
      value: shown(200),
      status: "saved",
    });
  });

  it("ne met plus l'état à jour après le démontage, mais envoie le dernier choix et relit le profil", async () => {
    const requests = controlRequests();
    const onSaved = vi.fn();
    const consoleError = vi.spyOn(console, "error");
    const { result, unmount } = renderHook(() =>
      useTrackPrivacy(shown(200), onSaved),
    );

    act(() => result.current.select(shown(500)));
    act(() => result.current.select(shown(1000)));
    unmount();

    await requests[0].succeed();
    expect(sentRadii(requests)).toEqual([500, 1000]);
    await requests[1].succeed();

    expect(sentRadii(requests)).toEqual([500, 1000]);
    expect(onSaved).toHaveBeenCalledOnce();
    expect(consoleError).not.toHaveBeenCalled();
  });
});
