import { useEffect, useState, useCallback, useSyncExternalStore } from "react";

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";
export type MapThemePreference = ResolvedTheme | "app";
export type ColorPalette = "lime-frost" | "violet-bloom" | "scarlet-snow";

const THEME_STORAGE_KEY = "stride_theme_preference";
const PALETTE_STORAGE_KEY = "stride_color_palette";
const MAP_THEME_STORAGE_KEY = "stride_map_theme";
const APPARENCE_MODIFIEE = "stride:apparence-modifiee";

function suivrePreferences(actualiser: () => void) {
  window.addEventListener(APPARENCE_MODIFIEE, actualiser);
  window.addEventListener("storage", actualiser);
  return () => {
    window.removeEventListener(APPARENCE_MODIFIEE, actualiser);
    window.removeEventListener("storage", actualiser);
  };
}

function lireTheme(): ThemePreference {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  return saved === "light" || saved === "dark" ? saved : "system";
}

function lirePalette(): ColorPalette {
  const saved = localStorage.getItem(PALETTE_STORAGE_KEY);
  return isColorPalette(saved) ? saved : "lime-frost";
}

function readMapTheme(): MapThemePreference {
  const saved = localStorage.getItem(MAP_THEME_STORAGE_KEY);
  return saved === "light" || saved === "dark" ? saved : "app";
}

function isColorPalette(value: string | null): value is ColorPalette {
  return (
    value === "lime-frost" ||
    value === "violet-bloom" ||
    value === "scarlet-snow"
  );
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || !window.matchMedia) {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applyThemeToDOM(resolved: ResolvedTheme) {
  if (typeof document === "undefined") return;

  document.documentElement.setAttribute("data-theme", resolved);
  if (document.body) {
    document.body.setAttribute("data-theme", resolved);
  }

  if (resolved === "dark") {
    document.documentElement.classList.add("ion-palette-dark");
    if (document.body) document.body.classList.add("ion-palette-dark");
  } else {
    document.documentElement.classList.remove("ion-palette-dark");
    if (document.body) document.body.classList.remove("ion-palette-dark");
  }
}

export function useThemeMode() {
  const theme = useSyncExternalStore<ThemePreference>(
    suivrePreferences,
    lireTheme,
    () => "system",
  );
  const palette = useSyncExternalStore<ColorPalette>(
    suivrePreferences,
    lirePalette,
    () => "lime-frost",
  );
  const mapTheme = useSyncExternalStore(
    suivrePreferences,
    readMapTheme,
    () => "app" as const,
  );
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(getSystemTheme);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? "dark" : "light");
    };

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener("change", handleChange);
      return () => mediaQuery.removeEventListener("change", handleChange);
    } else if (mediaQuery.addListener) {
      mediaQuery.addListener(handleChange);
      return () => mediaQuery.removeListener(handleChange);
    }
  }, []);

  const resolvedTheme: ResolvedTheme = theme === "system" ? systemTheme : theme;

  useEffect(() => {
    applyThemeToDOM(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.setAttribute("data-palette", palette);
    if (document.body) document.body.setAttribute("data-palette", palette);
  }, [palette]);

  const setTheme = useCallback((newTheme: ThemePreference) => {
    localStorage.setItem(THEME_STORAGE_KEY, newTheme);
    window.dispatchEvent(new Event(APPARENCE_MODIFIEE));
  }, []);

  const toggleTheme = useCallback(() => {
    const nextTheme: ResolvedTheme =
      resolvedTheme === "dark" ? "light" : "dark";
    setTheme(nextTheme);
  }, [resolvedTheme, setTheme]);

  const setPalette = useCallback((newPalette: ColorPalette) => {
    localStorage.setItem(PALETTE_STORAGE_KEY, newPalette);
    window.dispatchEvent(new Event(APPARENCE_MODIFIEE));
  }, []);

  const setMapTheme = useCallback((value: MapThemePreference) => {
    localStorage.setItem(MAP_THEME_STORAGE_KEY, value);
    window.dispatchEvent(new Event(APPARENCE_MODIFIEE));
  }, []);

  return {
    theme,
    resolvedTheme,
    mapTheme,
    resolvedMapTheme: mapTheme === "app" ? resolvedTheme : mapTheme,
    setMapTheme,
    palette,
    toggleTheme,
    setTheme,
    setPalette,
  };
}
