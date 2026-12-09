import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, beforeEach } from "vitest";
import { useThemeMode } from "./useThemeMode";

describe("useThemeMode hook", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-palette");
    document.body.removeAttribute("data-palette");
    document.documentElement.classList.remove("ion-palette-dark");
  });

  it("mémorise le thème de la carte indépendamment de celui de l’application", () => {
    const { result, unmount } = renderHook(() => useThemeMode());
    act(() => result.current.setTheme("dark"));
    expect(result.current.resolvedMapTheme).toBe("dark");
    act(() => result.current.setMapTheme("light"));
    expect(result.current.resolvedTheme).toBe("dark");
    unmount();

    const restored = renderHook(() => useThemeMode()).result;
    expect(restored.current.resolvedMapTheme).toBe("light");
    act(() => restored.current.setMapTheme("app"));
    expect(restored.current.resolvedMapTheme).toBe("dark");
  });

  it("mémorise le marqueur de carte et ignore un choix inconnu", () => {
    localStorage.setItem("stride_map_marker", "licorne");
    const { result, unmount } = renderHook(() => useThemeMode());
    expect(result.current.mapMarker).toBe("default");

    act(() => result.current.setMapMarker("comete"));
    expect(result.current.mapMarker).toBe("comete");
    expect(localStorage.getItem("stride_map_marker")).toBe("comete");
    unmount();

    expect(renderHook(() => useThemeMode()).result.current.mapMarker).toBe(
      "comete",
    );
  });

  it("uses Lime Frost when no valid palette preference exists", () => {
    localStorage.setItem("stride_color_palette", "unknown-palette");

    const { result } = renderHook(() => useThemeMode());

    expect(result.current.palette).toBe("lime-frost");
    expect(document.documentElement.getAttribute("data-palette")).toBe(
      "lime-frost",
    );
    expect(document.body.getAttribute("data-palette")).toBe("lime-frost");
  });

  it("restores and persists a supported color palette", () => {
    localStorage.setItem("stride_color_palette", "violet-bloom");
    const { result } = renderHook(() => useThemeMode());

    expect(result.current.palette).toBe("violet-bloom");

    act(() => {
      result.current.setPalette("scarlet-snow");
    });

    expect(result.current.palette).toBe("scarlet-snow");
    expect(localStorage.getItem("stride_color_palette")).toBe("scarlet-snow");
    expect(document.documentElement.getAttribute("data-palette")).toBe(
      "scarlet-snow",
    );
  });

  it("applique une palette régionale par ses variables, puis les retire", () => {
    localStorage.setItem("stride_color_palette", "region-93");
    const { result } = renderHook(() => useThemeMode());

    expect(result.current.palette).toBe("region-93");
    for (const element of [document.documentElement, document.body]) {
      expect(element.getAttribute("data-palette")).toBe("region-93");
      expect(element.style.getPropertyValue("--sq-region-primary")).toBe(
        "#9277d6",
      );
    }

    act(() => result.current.setPalette("lime-frost"));
    expect(
      document.documentElement.style.getPropertyValue("--sq-region-primary"),
    ).toBe("");
    expect(document.body.style.getPropertyValue("--sq-region-fg")).toBe("");
  });

  it("ignore une palette régionale inconnue", () => {
    localStorage.setItem("stride_color_palette", "region-99");
    expect(renderHook(() => useThemeMode()).result.current.palette).toBe(
      "lime-frost",
    );
  });

  it("keeps palette and appearance preferences independent", () => {
    const { result } = renderHook(() => useThemeMode());

    act(() => {
      result.current.setPalette("violet-bloom");
      result.current.setTheme("dark");
    });

    expect(result.current.palette).toBe("violet-bloom");
    expect(result.current.resolvedTheme).toBe("dark");
    expect(localStorage.getItem("stride_color_palette")).toBe("violet-bloom");
    expect(localStorage.getItem("stride_theme_preference")).toBe("dark");
  });

  it("defaults to resolved theme and toggles between light and dark", () => {
    const { result } = renderHook(() => useThemeMode());
    expect(["light", "dark"]).toContain(result.current.resolvedTheme);

    const initialTheme = result.current.resolvedTheme;
    act(() => {
      result.current.toggleTheme();
    });

    const nextTheme = result.current.resolvedTheme;
    expect(nextTheme).not.toBe(initialTheme);
    expect(localStorage.getItem("stride_theme_preference")).toBe(nextTheme);
    expect(document.documentElement.getAttribute("data-theme")).toBe(nextTheme);
  });

  it("allows explicitly setting theme", () => {
    const autreEcran = renderHook(() => useThemeMode());
    const { result } = renderHook(() => useThemeMode());

    act(() => {
      result.current.setTheme("dark");
    });
    expect(result.current.resolvedTheme).toBe("dark");
    expect(autreEcran.result.current.resolvedTheme).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(
      document.documentElement.classList.contains("ion-palette-dark"),
    ).toBe(true);

    act(() => {
      result.current.setTheme("light");
    });
    expect(result.current.resolvedTheme).toBe("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(
      document.documentElement.classList.contains("ion-palette-dark"),
    ).toBe(false);
  });
});
