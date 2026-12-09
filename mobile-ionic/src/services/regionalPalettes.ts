/**
 * Palettes régionales (#168) : une par région métropolitaine, débloquée en contribuant à un
 * défi collectif régional atteint (récompense `palette-region-<code>` de l'API). Elles ne
 * changent que les accents : surfaces, textes et ombres restent ceux de Lime Frost. Le choix
 * reste sur l'appareil, comme les autres palettes.
 *
 * Seule source des couleurs : Apparence, la page Récompenses et les variables `--sq-region-*`
 * que lit design-system.css en dérivent. Couleurs de la planche validée ; les accents en
 * sont assombris (clair) ou éclaircis (sombre) d'un cran pour dépasser 4,5:1 sur toutes les
 * surfaces de leur mode, carte secondaire comprise, et `fg` dépasse 4,5:1 sur `primary`
 * (vérifié par le test). En mode sombre, l'accent sombre sert aussi de couleur principale,
 * avec un texte noir, comme le lime de Lime Frost : un texte coloré par la couleur
 * principale y reste lisible.
 */
export type RegionalPaletteId = `region-${string}`;

export interface RegionalPalette {
  /** Valeur de `data-palette` et du choix enregistré sur l'appareil. */
  id: RegionalPaletteId;
  /** Récompense qui la débloque (catalogue de l'API). */
  rewardId: string;
  /** Région, nom officiel. */
  region: string;
  /** Paysage qui l'inspire, affiché dans Apparence. */
  name: string;
  primary: string;
  /** Texte posé sur `primary` (boutons). */
  fg: "#000000" | "#ffffff";
  /** Accent en texte ou en icône sur fond clair. */
  accentLight: string;
  /** Accent en texte ou en icône sur fond sombre, et couleur principale du mode sombre. */
  accentDark: string;
}

const palette = (
  code: string,
  region: string,
  name: string,
  colors: Pick<
    RegionalPalette,
    "primary" | "fg" | "accentLight" | "accentDark"
  >,
): RegionalPalette => ({
  id: `region-${code}`,
  rewardId: `palette-region-${code}`,
  region,
  name,
  ...colors,
});

export const REGIONAL_PALETTES: readonly RegionalPalette[] = [
  palette("11", "Île-de-France", "Zinc des toits", {
    primary: "#5b7b9a",
    fg: "#000000",
    accentLight: "#4e6883",
    accentDark: "#7994ad",
  }),
  palette("24", "Centre-Val de Loire", "Tuffeau des châteaux", {
    primary: "#c99a3e",
    fg: "#000000",
    accentLight: "#7f6127",
    accentDark: "#c99a3e",
  }),
  palette("27", "Bourgogne-Franche-Comté", "Vigne de Bourgogne", {
    primary: "#9b2348",
    fg: "#ffffff",
    accentLight: "#9b2348",
    accentDark: "#c47c93",
  }),
  palette("28", "Normandie", "Bocage normand", {
    primary: "#2f8a57",
    fg: "#000000",
    accentLight: "#277348",
    accentDark: "#559f76",
  }),
  palette("32", "Hauts-de-France", "Côte d’Opale", {
    primary: "#2aa7c9",
    fg: "#000000",
    accentLight: "#1c6f86",
    accentDark: "#2aa7c9",
  }),
  palette("44", "Grand Est", "Grès rose des Vosges", {
    primary: "#d0566f",
    fg: "#000000",
    accentLight: "#a7455a",
    accentDark: "#d77287",
  }),
  palette("52", "Pays de la Loire", "Estuaire de la Loire", {
    primary: "#1f9e8a",
    fg: "#000000",
    accentLight: "#167364",
    accentDark: "#28a28f",
  }),
  palette("53", "Bretagne", "Océan breton", {
    primary: "#1f6fd6",
    fg: "#ffffff",
    accentLight: "#1c64c1",
    accentDark: "#5693e0",
  }),
  palette("75", "Nouvelle-Aquitaine", "Dune du Pilat", {
    primary: "#e08a2c",
    fg: "#000000",
    accentLight: "#90591d",
    accentDark: "#e08a2c",
  }),
  palette("76", "Occitanie", "Brique toulousaine", {
    primary: "#c9503a",
    fg: "#000000",
    accentLight: "#ad4432",
    accentDark: "#d57766",
  }),
  palette("84", "Auvergne-Rhône-Alpes", "Gentiane des alpages", {
    primary: "#4a55d4",
    fg: "#ffffff",
    accentLight: "#4a55d4",
    accentDark: "#828ae1",
  }),
  palette("93", "Provence-Alpes-Côte d’Azur", "Lavande", {
    primary: "#9277d6",
    fg: "#000000",
    accentLight: "#6e5aa1",
    accentDark: "#9b83d9",
  }),
  palette("94", "Corse", "Maquis", {
    primary: "#6f8a2a",
    fg: "#000000",
    accentLight: "#586e21",
    accentDark: "#829a46",
  }),
];

export function findRegionalPalette(id: string): RegionalPalette | undefined {
  return REGIONAL_PALETTES.find((item) => item.id === id);
}

/** Surfaces de Lime Frost, gardées par les palettes régionales (aperçu des pastilles). */
export const LIME_FROST_SURFACES = ["#0f172a", "#e9eee4"] as const;

type Rgb = [number, number, number];

function channels(hex: string): Rgb {
  const channel = (start: number) =>
    Number.parseInt(hex.slice(start, start + 2), 16);
  return [channel(1), channel(3), channel(5)];
}

function toHex(values: Rgb): string {
  return `#${values.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

/** Mélange `hex` vers `target` (0 : inchangé, 1 : `target`). */
function mix(hex: string, target: string, amount: number): string {
  const [r, g, b] = channels(hex);
  const [tr, tg, tb] = channels(target);
  return toHex([
    r + (tr - r) * amount,
    g + (tg - g) * amount,
    b + (tb - b) * amount,
  ]);
}

export const REGIONAL_PALETTE_VARIABLES = [
  "--sq-region-primary",
  "--sq-region-rgb",
  "--sq-region-tint",
  "--sq-region-shade",
  "--sq-region-fg",
  "--sq-region-fg-rgb",
  "--sq-region-accent-light",
  "--sq-region-accent-dark",
  "--sq-region-dark-rgb",
  "--sq-region-dark-tint",
  "--sq-region-dark-shade",
] as const;

type RegionalPaletteVariable = (typeof REGIONAL_PALETTE_VARIABLES)[number];

/** Valeurs des variables `--sq-region-*` que design-system.css traduit en jetons d'accent. */
export function regionalPaletteVariables(
  item: RegionalPalette,
): Record<RegionalPaletteVariable, string> {
  return {
    "--sq-region-primary": item.primary,
    "--sq-region-rgb": channels(item.primary).join(", "),
    "--sq-region-tint": mix(item.primary, "#ffffff", 0.2),
    "--sq-region-shade": mix(item.primary, "#000000", 0.15),
    "--sq-region-fg": item.fg,
    "--sq-region-fg-rgb": channels(item.fg).join(", "),
    "--sq-region-accent-light": item.accentLight,
    "--sq-region-accent-dark": item.accentDark,
    "--sq-region-dark-rgb": channels(item.accentDark).join(", "),
    "--sq-region-dark-tint": mix(item.accentDark, "#ffffff", 0.2),
    "--sq-region-dark-shade": mix(item.accentDark, "#000000", 0.15),
  };
}
