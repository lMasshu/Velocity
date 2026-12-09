import { useEffect, useState, useCallback, useSyncExternalStore } from "react";
import {
  findRegionalPalette,
  REGIONAL_PALETTE_VARIABLES,
  regionalPaletteVariables,
  type RegionalPaletteId,
} from "../services/regionalPalettes";
import {
  DEFAULT_MAP_MARKER,
  mapMarkerOrDefault,
  type MapMarkerId,
} from "../services/mapMarkers";

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";
export type MapThemePreference = ResolvedTheme | "app";
export type BasePalette = "lime-frost" | "violet-bloom" | "scarlet-snow";
/** Palette de base, ou palette régionale débloquée (#168). */
export type ColorPalette = BasePalette | RegionalPaletteId;
export const DEFAULT_PALETTE: BasePalette = "lime-frost";

const THEME_STORAGE_KEY = "stride_theme_preference";
const PALETTE_STORAGE_KEY = "stride_color_palette";
const MAP_THEME_STORAGE_KEY = "stride_map_theme";
const MAP_MARKER_STORAGE_KEY = "stride_map_marker";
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

/** Palette enregistrée sur l'appareil, Lime Frost par défaut. */
export function lirePalette(): ColorPalette {
  const saved = localStorage.getItem(PALETTE_STORAGE_KEY);
  return isColorPalette(saved) ? saved : DEFAULT_PALETTE;
}

/** Enregistre la palette sur l'appareil ; chaque écran monté la relit aussitôt. */
export function savePalette(palette: ColorPalette) {
  localStorage.setItem(PALETTE_STORAGE_KEY, palette);
  window.dispatchEvent(new Event(APPARENCE_MODIFIEE));
}

function readMapTheme(): MapThemePreference {
  const saved = localStorage.getItem(MAP_THEME_STORAGE_KEY);
  return saved === "light" || saved === "dark" ? saved : "app";
}

/** Marqueur de carte enregistré sur l'appareil (#168), celui par défaut sinon. */
export function lireMarqueurCarte(): MapMarkerId {
  return mapMarkerOrDefault(localStorage.getItem(MAP_MARKER_STORAGE_KEY) ?? "")
    .id;
}

/** Enregistre le marqueur de carte sur l'appareil ; la carte le relit aussitôt. */
export function saveMapMarker(marker: MapMarkerId) {
  localStorage.setItem(MAP_MARKER_STORAGE_KEY, marker);
  window.dispatchEvent(new Event(APPARENCE_MODIFIEE));
}

function isColorPalette(value: string | null): value is ColorPalette {
  return (
    value === "lime-frost" ||
    value === "violet-bloom" ||
    value === "scarlet-snow" ||
    (value !== null && findRegionalPalette(value) !== undefined)
  );
}

/**
 * Pose la palette sur `html` et `body`. Une palette régionale y ajoute ses variables
 * `--sq-region-*`, que design-system.css traduit en jetons d'accent ; elles sont retirées
 * pour les autres palettes.
 */
function applyPaletteToDOM(palette: ColorPalette) {
  if (typeof document === "undefined") return;
  const regional = findRegionalPalette(palette);
  const variables = regional ? regionalPaletteVariables(regional) : undefined;

  for (const element of [document.documentElement, document.body]) {
    if (!element) continue;
    element.setAttribute("data-palette", palette);
    for (const name of REGIONAL_PALETTE_VARIABLES) {
      if (variables) element.style.setProperty(name, variables[name]);
      else element.style.removeProperty(name);
    }
  }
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
    () => DEFAULT_PALETTE,
  );
  const mapTheme = useSyncExternalStore(
    suivrePreferences,
    readMapTheme,
    () => "app" as const,
  );
  const mapMarker = useSyncExternalStore<MapMarkerId>(
    suivrePreferences,
    lireMarqueurCarte,
    () => DEFAULT_MAP_MARKER,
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
    applyPaletteToDOM(palette);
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

  const setPalette = useCallback(savePalette, []);
  const setMapMarker = useCallback(saveMapMarker, []);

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
    mapMarker,
    setMapMarker,
    palette,
    toggleTheme,
    setTheme,
    setPalette,
  };
}
