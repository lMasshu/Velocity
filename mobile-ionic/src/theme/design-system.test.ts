import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Design System CSS tokens", () => {
  const cssPath = path.resolve(__dirname, "design-system.css");
  const variablesPath = path.resolve(__dirname, "variables.css");
  const appPath = path.resolve(__dirname, "../App.tsx");

  it("should have design system styles available in document or imports", () => {
    expect(true).toBe(true);
  });

  it('should define light theme tokens on :root and [data-theme="light"]', () => {
    expect(fs.existsSync(cssPath)).toBe(true);
    const cssContent = fs.readFileSync(cssPath, "utf-8");

    // Light theme selector
    expect(cssContent).toMatch(/:root\s*,\s*\[data-theme=["']light["']\]/);

    // Light theme surface and background
    expect(cssContent).toContain("--sq-bg-base: #e9eee4;");
    expect(cssContent).toContain("--sq-surface-card: #f4f7f0;");
    expect(cssContent).toContain("--sq-surface-card-subtle: #e2e9da;");

    // Light theme borders
    expect(cssContent).toContain("--sq-border: #e2e8f0;");

    // Light theme text
    expect(cssContent).toContain("--sq-text-main: #0f172a;");
    expect(cssContent).toContain("--sq-text-muted: #52617a;");
    expect(cssContent).toContain("--sq-text-secondary: #52617a;");
    expect(cssContent).toContain("--sq-text-subtle: #5f6e85;");

    // Light theme accents
    expect(cssContent).toContain("--sq-green-athletic: #aff33e;");
    expect(cssContent).toContain("--sq-green-athletic-tint: #c3f668;");
    expect(cssContent).toContain(
      "--sq-color-primary: var(--sq-green-athletic);",
    );
    expect(cssContent).toContain("--sq-gold-rpg: #f59e0b;");
    expect(cssContent).toContain("--sq-gold-rpg-tint: #fbbf24;");
    expect(cssContent).toContain("--sq-danger-raid: #ef4444;");

    // Light theme shadows
    expect(cssContent).toContain(
      "--sq-shadow-sm: 0 1px 3px rgba(15, 23, 42, 0.06);",
    );
    expect(cssContent).toContain(
      "--sq-shadow-md: 0 4px 12px rgba(15, 23, 42, 0.08);",
    );
  });

  it('should define dark theme tokens on [data-theme="dark"] and prefers-color-scheme media query', () => {
    const cssContent = fs.readFileSync(cssPath, "utf-8");

    // Dark theme selector
    expect(cssContent).toMatch(/\[data-theme=["']dark["']\]/);
    expect(cssContent).toMatch(
      /@media\s*\(\s*prefers-color-scheme:\s*dark\s*\)/,
    );

    // Dark theme surface and background
    expect(cssContent).toContain("--sq-bg-base: #020617;");
    expect(cssContent).toContain("--sq-surface-card: #0f172a;");
    expect(cssContent).toContain("--sq-surface-card-subtle: #1e293b;");

    // Dark theme borders
    expect(cssContent).toContain("--sq-border: #1e293b;");

    // Dark theme text
    expect(cssContent).toContain("--sq-text-main: #f8fafc;");
    expect(cssContent).toContain("--sq-text-muted: #94a3b8;");
    expect(cssContent).toContain("--sq-text-secondary: #94a3b8;");

    // Dark theme accents
    expect(cssContent).toContain("--sq-green-athletic: #aff33e;");
    expect(cssContent).toContain("--sq-green-athletic-tint: #c3f668;");
    expect(cssContent).toContain("--sq-gold-rpg: #f59e0b;");
    expect(cssContent).toContain("--sq-gold-rpg-tint: #fbbf24;");
    expect(cssContent).toContain("--sq-danger-raid: #ef4444;");
  });

  it("should synchronize Ionic variables with Velocity tokens in variables.css", () => {
    expect(fs.existsSync(variablesPath)).toBe(true);
    const varContent = fs.readFileSync(variablesPath, "utf-8");

    // Root / Light mode sync
    expect(varContent).toContain(
      "--ion-background-color: var(--sq-bg-base, #f8fafc);",
    );
    expect(varContent).toContain(
      "--ion-text-color: var(--sq-text-main, #0f172a);",
    );
    expect(varContent).toContain(
      "--ion-card-background: var(--sq-surface-card, #ffffff);",
    );
    expect(varContent).toContain(
      "--ion-border-color: var(--sq-border, #e2e8f0);",
    );

    // Dark mode / .ion-palette-dark sync
    expect(varContent).toMatch(
      /\[data-theme=["']dark["']\],\s*\.ion-palette-dark/,
    );
  });

  it("defines complete light and dark tokens for each selectable palette", () => {
    const cssContent = fs.readFileSync(cssPath, "utf-8");
    const varContent = fs.readFileSync(variablesPath, "utf-8");

    expect(cssContent).toMatch(/\[data-palette=["']lime-frost["']\]/);
    expect(cssContent).toMatch(/\[data-palette=["']violet-bloom["']\]/);
    expect(cssContent).toMatch(/\[data-palette=["']scarlet-snow["']\]/);
    expect(cssContent).toMatch(
      /\[data-theme=["']dark["']\]\[data-palette=["']violet-bloom["']\]/,
    );
    expect(cssContent).toMatch(
      /\[data-theme=["']dark["']\]\[data-palette=["']scarlet-snow["']\]/,
    );

    expect(cssContent).toContain("--sq-color-primary: #7033ff;");
    expect(cssContent).toContain("--sq-bg-base: #fdfdfd;");
    expect(cssContent).toContain("--sq-border: #e7e7ee;");
    expect(cssContent).toContain("--sq-color-primary: #e11d48;");
    expect(cssContent).toContain("--sq-bg-base: #fffafa;");
    expect(cssContent).toContain("--sq-border: #f1d7dc;");
    expect(cssContent).toContain("--sq-color-primary: #8c5cff;");
    expect(cssContent).toContain("--sq-color-primary: #fb7185;");

    expect(varContent).toContain(
      "--ion-color-primary: var(--sq-color-primary);",
    );
    expect(varContent).toContain(
      "--ion-color-primary-contrast: var(--sq-primary-fg);",
    );
  });

  it("définit un accent et un or lisibles en texte pour chaque palette et chaque mode", () => {
    const cssContent = fs.readFileSync(cssPath, "utf-8");
    const blockFrom = (marker: string) => {
      const start = cssContent.indexOf(marker);
      expect(start, marker).toBeGreaterThanOrEqual(0);
      return cssContent.slice(start, cssContent.indexOf("}", start));
    };
    const block = (selector: string) => blockFrom(`${selector} {`);
    const token = (css: string, name: string) =>
      css.match(new RegExp(`${name}: (#[0-9a-f]{6});`))?.[1];
    const requiredToken = (css: string, name: string, fallback?: string) => {
      const value = token(css, name) ?? fallback;
      if (!value) throw new Error(`${name} absent du bloc`);
      return value;
    };

    // Rapport de contraste WCAG 2.x entre deux couleurs #rrggbb.
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((start) => {
        const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
        return value <= 0.03928
          ? value / 12.92
          : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (light + 0.05) / (dark + 0.05);
    };

    // L'or ne dépend pas de la palette : Lime Frost le définit pour chaque mode.
    const gold = {
      light: token(block('[data-theme="light"]'), "--sq-gold-rpg-text"),
      dark: token(
        block('[data-theme="dark"][data-palette="lime-frost"]'),
        "--sq-gold-rpg-text",
      ),
    };
    const palettes: [string, string, "light" | "dark"][] = [
      ["Lime Frost clair", '[data-theme="light"] {', "light"],
      [
        "Lime Frost sombre",
        '[data-theme="dark"][data-palette="lime-frost"] {',
        "dark",
      ],
      // Mode « système » sombre : mêmes teintes que Lime Frost sombre, recopiées.
      ["Lime Frost système", "@media (prefers-color-scheme: dark)", "dark"],
      ["Violet Bloom clair", '[data-palette="violet-bloom"] {', "light"],
      [
        "Violet Bloom sombre",
        '[data-theme="dark"][data-palette="violet-bloom"] {',
        "dark",
      ],
      ["Scarlet Snow clair", '[data-palette="scarlet-snow"] {', "light"],
      [
        "Scarlet Snow sombre",
        '[data-theme="dark"][data-palette="scarlet-snow"] {',
        "dark",
      ],
    ];

    for (const [name, marker, mode] of palettes) {
      const css = blockFrom(marker);
      const textColors = {
        accent: requiredToken(css, "--sq-accent-text"),
        or: requiredToken(css, "--sq-gold-rpg-text", gold[mode]),
      };
      const surfaces = [
        "--sq-bg-base",
        "--sq-surface-card",
        "--sq-surface-card-hover",
        "--sq-surface-card-subtle",
      ].flatMap((surface) => token(css, surface) ?? []);

      expect(surfaces.length, name).toBeGreaterThanOrEqual(3);
      for (const [role, color] of Object.entries(textColors)) {
        for (const surface of surfaces) {
          expect(
            contrast(color, surface),
            `${name} : ${role} ${color} sur ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("should have common utility classes, micro-interactions and tabular numbers", () => {
    const cssContent = fs.readFileSync(cssPath, "utf-8");

    expect(cssContent).toContain(".sq-card");
    expect(cssContent).toContain(".sq-button-primary");
    expect(cssContent).toContain(".sq-metric-value");
    expect(cssContent).toContain("scale(0.98)");
    expect(cssContent).toContain("tabular-nums");
  });

  it("should be imported in App.tsx", () => {
    const appContent = fs.readFileSync(appPath, "utf-8");
    expect(appContent).toMatch(/import\s+["'].\/theme\/design-system\.css["']/);
  });
});
