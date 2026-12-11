import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDeviceHeading } from "./useDeviceHeading";

const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;

const runFrames = (durationMs: number) => {
  for (let time = 16; time <= durationMs; time += 16) {
    const pending = [...frames.values()];
    frames.clear();
    act(() => pending.forEach((callback) => callback(time)));
  }
};

const orient = (
  alpha: number | null,
  {
    beta = 0,
    gamma = 0,
    absolute = true,
    type = "deviceorientationabsolute",
  } = {},
) => {
  const event = Object.assign(new Event(type), {
    alpha,
    beta,
    gamma,
    absolute,
  });
  act(() => {
    window.dispatchEvent(event);
  });
};

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", {
    value: hidden,
    configurable: true,
  });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};

const supportAbsoluteOrientation = () =>
  Object.defineProperty(window, "ondeviceorientationabsolute", {
    value: null,
    configurable: true,
    writable: true,
  });

beforeEach(() => {
  frames.clear();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.spyOn(performance, "now").mockReturnValue(0);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "ondeviceorientationabsolute");
  Reflect.deleteProperty(document, "hidden");
  Reflect.deleteProperty(window.screen, "orientation");
});

describe("useDeviceHeading", () => {
  it("transmet le cap du haut de l'écran dès le premier relevé absolu", () => {
    supportAbsoluteOrientation();
    const onHeading = vi.fn();
    renderHook(() => useDeviceHeading(true, onHeading));

    orient(90);

    expect(onHeading).toHaveBeenCalledTimes(1);
    expect(onHeading.mock.calls[0][0]).toBeCloseTo(270);
  });

  it("suit la rotation du téléphone en passant par le nord", () => {
    supportAbsoluteOrientation();
    const onHeading = vi.fn();
    renderHook(() => useDeviceHeading(true, onHeading));

    orient(10);
    orient(350);
    runFrames(1000);

    const headings = onHeading.mock.calls.map(([heading]) => heading);
    expect(headings[0]).toBeCloseTo(350);
    expect(headings.length).toBeGreaterThan(2);
    expect(headings.every((h) => h >= 350 || h <= 10)).toBe(true);
    // Le dernier pas transmis est à moins d'un degré de la mesure.
    expect(headings.at(-1)).toBeGreaterThan(9);
  });

  it("ne tremble pas sous le bruit du capteur à l'arrêt", () => {
    supportAbsoluteOrientation();
    const onHeading = vi.fn();
    renderHook(() => useDeviceHeading(true, onHeading));

    orient(90);
    for (const alpha of [90.4, 89.6, 90.3, 89.7, 90.5, 89.5]) {
      orient(alpha);
      runFrames(48);
    }

    expect(onHeading).toHaveBeenCalledTimes(1);
  });

  it("repasse à la pastille sans cap fiable, puis retrouve la flèche", () => {
    supportAbsoluteOrientation();
    const onHeading = vi.fn();
    renderHook(() => useDeviceHeading(true, onHeading));

    orient(90);
    orient(null);
    const backwards = (Math.acos((1 - Math.sqrt(5)) / 2) * 180) / Math.PI;
    orient(0, { beta: backwards });
    orient(0);

    const headings = onHeading.mock.calls.map(([heading]) => heading);
    expect(headings).toHaveLength(3);
    expect(headings[0]).toBeCloseTo(270);
    expect(headings[1]).toBeNull();
    expect(headings[2]).toBeCloseTo(0);
  });

  it("n'utilise pas une orientation relative à la position de départ", () => {
    const onHeading = vi.fn();
    renderHook(() => useDeviceHeading(true, onHeading));

    orient(90, { type: "deviceorientation", absolute: false });
    orient(null, { type: "deviceorientation" });
    expect(onHeading).not.toHaveBeenCalled();

    orient(90, { type: "deviceorientation" });
    expect(onHeading.mock.calls[0][0]).toBeCloseTo(270);
  });

  it("suit le haut de l'écran quand l'appli est en paysage", () => {
    supportAbsoluteOrientation();
    Object.defineProperty(window.screen, "orientation", {
      value: { angle: 90 },
      configurable: true,
    });
    const onHeading = vi.fn();
    renderHook(() => useDeviceHeading(true, onHeading));

    orient(0);

    expect(onHeading.mock.calls[0][0]).toBeCloseTo(90);
  });

  it("n'écoute que pendant l'affichage et oublie le cap en partant", () => {
    supportAbsoluteOrientation();
    const onHeading = vi.fn();
    const { rerender } = renderHook(
      ({ enabled }) => useDeviceHeading(enabled, onHeading),
      { initialProps: { enabled: false } },
    );

    orient(90);
    expect(onHeading).not.toHaveBeenCalled();

    rerender({ enabled: true });
    orient(90);
    rerender({ enabled: false });
    orient(0);
    rerender({ enabled: true });
    expect(onHeading.mock.calls.map(([heading]) => heading)).toEqual([
      expect.closeTo(270),
      null,
    ]);

    orient(180);
    expect(onHeading).toHaveBeenLastCalledWith(expect.closeTo(180));
  });

  it("oublie le cap quand l'appli passe en arrière-plan et le reprend au retour", () => {
    supportAbsoluteOrientation();
    const onHeading = vi.fn();
    renderHook(() => useDeviceHeading(true, onHeading));

    orient(90);
    setHidden(true);
    orient(0);
    expect(onHeading).toHaveBeenLastCalledWith(null);

    setHidden(false);
    orient(0);
    expect(onHeading).toHaveBeenCalledTimes(3);
    expect(onHeading).toHaveBeenLastCalledWith(expect.closeTo(0));
  });
});
