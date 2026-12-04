import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ActivitySplits from "./ActivitySplits";
import type { ActivitySplit } from "../services/activityAnalysis";

/** Kilomètre complet par défaut, à plat. */
function split(
  overrides: Partial<ActivitySplit> & Pick<ActivitySplit, "index">,
): ActivitySplit {
  return {
    meters: 1000,
    seconds: 300,
    altitudeDeltaMeters: 0,
    isFastest: false,
    ...overrides,
  };
}

/** Deux kilomètres, dont le plus rapide, puis un reste de 350 m sans altitude. */
const RUN_SPLITS: ActivitySplit[] = [
  split({ index: 1, seconds: 272, altitudeDeltaMeters: 12.4 }),
  split({ index: 2, seconds: 245, altitudeDeltaMeters: -3.2, isFastest: true }),
  split({ index: 3, meters: 350.2, seconds: 99, altitudeDeltaMeters: null }),
];

/** Textes de chaque ligne du corps du tableau, en-tête de ligne compris. */
function bodyRows(): string[][] {
  const table = screen.getByRole("table", { name: "Passages par kilomètre" });
  const [, ...rows] = within(table).getAllByRole("row");
  return rows.map((row) =>
    Array.from(
      row.querySelectorAll("th, td"),
      (cell) => cell.textContent ?? "",
    ),
  );
}

/** Largeurs des barres décoratives, dans l'ordre des lignes. */
function barWidths(container: HTMLElement): string[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(".sq-activity-splits-bar-fill"),
  ).map((bar) => bar.style.width);
}

describe("ActivitySplits", () => {
  it("n'affiche rien sans passage", () => {
    const { container } = render(
      <ActivitySplits splits={[]} activityType="run" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("présente un tableau dans sa propre carte, titrée « Passages par kilomètre »", () => {
    render(<ActivitySplits splits={RUN_SPLITS} activityType="run" />);

    const region = screen.getByRole("region", {
      name: "Passages par kilomètre",
    });
    expect(region).toHaveClass("sq-card", "sq-detail-section");
    expect(
      within(region).getByRole("heading", {
        level: 2,
        name: "Passages par kilomètre",
      }),
    ).toBeInTheDocument();
    expect(
      within(region)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Km", "Allure", "Dén.", "Temps"]);
    expect(
      within(region).getByRole("columnheader", { name: "Dénivelé" }),
    ).toContainHTML('<abbr title="Dénivelé">Dén.</abbr>');
  });

  it("donne pour chaque passage son allure, son dénivelé signé et son temps compact", () => {
    render(<ActivitySplits splits={RUN_SPLITS} activityType="run" />);

    expect(bodyRows()).toEqual([
      ["1", `4'32"/km`, "+12 m", "4:32"],
      ["2 (le plus rapide)", `4'05"/km`, "−3 m", "4:05"],
      ["0,35 km", `4'43"/km`, "–", "1:39"],
    ]);
  });

  it("annonce le passage le plus rapide aux lecteurs d'écran, en plus de la couleur", () => {
    render(<ActivitySplits splits={RUN_SPLITS} activityType="run" />);

    const fastest = screen.getByRole("rowheader", {
      name: "2 (le plus rapide)",
    });
    expect(within(fastest).getByText("(le plus rapide)")).toHaveClass(
      "sq-visually-hidden",
    );
    expect(fastest.closest("tr")).toHaveClass("is-fastest");
    expect(screen.getAllByText("(le plus rapide)")).toHaveLength(1);
  });

  it("dessine des barres décoratives proportionnelles à la vitesse du plus rapide", () => {
    const { container } = render(
      <ActivitySplits splits={RUN_SPLITS} activityType="run" />,
    );

    // 245 s au km sert de référence : 245 / 272 = 90,1 %, puis 350,2 m en 99 s = 86,7 %.
    expect(barWidths(container)).toEqual(["90.1%", "100%", "86.7%"]);
    for (const bar of container.querySelectorAll(".sq-activity-splits-bar")) {
      expect(bar).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("borne la barre d'un reste final plus rapide que le meilleur kilomètre", () => {
    const { container } = render(
      <ActivitySplits
        splits={[
          split({ index: 1, seconds: 250 }),
          split({ index: 2, meters: 200, seconds: 30 }),
        ]}
        activityType="run"
      />,
    );

    expect(barWidths(container)).toEqual(["100%", "100%"]);
  });

  it("affiche la vitesse pour le vélo", () => {
    render(
      <ActivitySplits
        splits={[split({ index: 1, seconds: 120 })]}
        activityType="bike"
      />,
    );

    expect(
      screen.getByRole("columnheader", { name: "Vitesse" }),
    ).toBeInTheDocument();
    expect(bodyRows()).toEqual([["1", "30,0 km/h", "0 m", "2:00"]]);
  });

  it("donne l'allure aux 100 m en natation, sans colonne de dénivelé", () => {
    render(
      <ActivitySplits
        splits={[split({ index: 1, seconds: 1200, altitudeDeltaMeters: 2 })]}
        activityType="swim"
      />,
    );

    expect(
      screen.getAllByRole("columnheader").map((header) => header.textContent),
    ).toEqual(["Km", "Allure", "Temps"]);
    expect(bodyRows()).toEqual([["1", `2'00"/100 m`, "20:00"]]);
  });

  it("retire la colonne du dénivelé quand aucun passage n'a d'altitude", () => {
    render(
      <ActivitySplits
        splits={[
          split({ index: 1, altitudeDeltaMeters: null }),
          split({
            index: 2,
            meters: 500,
            seconds: 150,
            altitudeDeltaMeters: null,
          }),
        ]}
        activityType="walk"
      />,
    );

    expect(
      screen.queryByRole("columnheader", { name: "Dénivelé" }),
    ).not.toBeInTheDocument();
  });

  it("arrondit le dénivelé au mètre, sans signe pour zéro", () => {
    render(
      <ActivitySplits
        splits={[
          split({ index: 1, altitudeDeltaMeters: 0.4 }),
          split({ index: 2, altitudeDeltaMeters: -0.4 }),
          split({ index: 3, altitudeDeltaMeters: 1249.6 }),
          split({ index: 4, altitudeDeltaMeters: -12.6 }),
        ]}
        activityType="trail"
      />,
    );

    expect(bodyRows().map((cells) => cells[2])).toEqual([
      "0 m",
      "0 m",
      "+1 250 m",
      "−13 m",
    ]);
  });

  it("garde un reste final entre 0,01 et 0,99 km, jamais « 0,00 » ni « 1,00 »", () => {
    render(
      <ActivitySplits
        splits={[
          split({ index: 1 }),
          split({ index: 2, meters: 3, seconds: 1 }),
        ]}
        activityType="run"
      />,
    );
    expect(bodyRows()[1][0]).toBe("0,01 km");
  });

  it("arrondit un long reste final sans l'afficher comme un kilomètre complet", () => {
    render(
      <ActivitySplits
        splits={[split({ index: 1, meters: 996, seconds: 299 })]}
        activityType="run"
      />,
    );

    expect(bodyRows()[0][0]).toBe("0,99 km");
  });

  it("donne les temps de plus d'une heure avec les heures", () => {
    render(
      <ActivitySplits
        splits={[split({ index: 1, seconds: 3723 })]}
        activityType="hike"
      />,
    );

    expect(bodyRows()[0][3]).toBe("1:02:03");
  });
});
