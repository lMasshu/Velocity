import { render, screen, within } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import RaidBossBanner, { type RaidBossBannerProps } from "./RaidBossBanner";

/** Défi régional en cours : 65 000 points atteints sur un objectif de 100 000. */
const regional: RaidBossBannerProps = {
  name: "Bretagne",
  location: "Ta contribution : 1 234 points",
  currentHp: 35_000,
  maxHp: 100_000,
  endsIn: "Fin dans 3 j 14 h",
  status: "active",
  scope: "regional",
};

/** Remplace les espaces insécables (fines ou non) par des espaces simples. */
function plain(text: string | null): string | undefined {
  return text?.replace(/\s/g, " ");
}

function card(title: string): HTMLElement {
  const element = screen
    .getByRole("heading", { name: title })
    .closest(".sq-raid-boss-card");
  if (!(element instanceof HTMLElement)) {
    throw new Error(`Carte introuvable : ${title}`);
  }
  return element;
}

/**
 * Barre d'un défi : la piste porte le rôle et le nom du défi, le remplissage
 * porte la largeur.
 */
function progressBar(challenge: string): {
  track: HTMLElement;
  fill: HTMLElement;
} {
  const track = screen.getByRole("progressbar", {
    name: `Progression collective : ${challenge}`,
  });
  const fill = track.querySelector(".sq-progress-bar");
  if (!(fill instanceof HTMLElement)) {
    throw new Error(`Remplissage introuvable : ${challenge}`);
  }
  return { track, fill };
}

describe("RaidBossBanner", () => {
  it("remplit la barre avec la progression collective", () => {
    render(<RaidBossBanner {...regional} />);

    const { track, fill } = progressBar("Bretagne");
    expect(track).toHaveClass("sq-progress");
    expect(track).toHaveAttribute("aria-valuenow", "65");
    expect(plain(track.getAttribute("aria-valuetext"))).toBe(
      "65 000 points sur 100 000 (65 %)",
    );
    expect(fill).toHaveStyle({ width: "65%" });
    // Comparaison exacte : getByText fusionne les blancs et accepterait une
    // espace ordinaire, qui laisserait « % » seul en début de ligne.
    expect(
      card("Bretagne").querySelector(".sq-raid-hp-percent")?.textContent,
    ).toBe("65\u00a0%");
    expect(screen.getByText("65 000 / 100 000 points")).toBeInTheDocument();
    expect(
      screen.getByText("Objectif commun : 100 000 points"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Ta contribution : 1 234 points"),
    ).toBeInTheDocument();
    expect(screen.getByText("Fin dans 3 j 14 h")).toBeInTheDocument();
    expect(screen.getByText("Régional")).toBeInTheDocument();
    expect(card("Bretagne")).toHaveClass("sq-raid-boss-card--regional");
  });

  it("part d'une barre vide tant que personne n'a contribué", () => {
    render(
      <RaidBossBanner
        {...regional}
        currentHp={250_000}
        maxHp={250_000}
        location="Ta contribution : 0 point"
      />,
    );

    // La piste, qui porte le rôle, garde toute sa largeur même à 0 %.
    const { track, fill } = progressBar("Bretagne");
    expect(track).toHaveAttribute("aria-valuenow", "0");
    expect(fill).toHaveStyle({ width: "0%" });
    expect(screen.getByText("0 %")).toBeInTheDocument();
    expect(screen.getByText("0 / 250 000 points")).toBeInTheDocument();
  });

  it("plafonne à 99 % tant que l'objectif n'est pas déclaré atteint", () => {
    render(
      <RaidBossBanner
        {...regional}
        name="France"
        scope="national"
        currentHp={1}
        maxHp={2_500_000}
      />,
    );

    const { track, fill } = progressBar("France");
    expect(track).toHaveAttribute("aria-valuenow", "99");
    expect(fill).toHaveStyle({ width: "99%" });
    expect(screen.getByText("99 %")).toBeInTheDocument();
    expect(
      screen.getByText("2 499 999 / 2 500 000 points"),
    ).toBeInTheDocument();
    expect(screen.queryByText("100 %")).not.toBeInTheDocument();
  });

  it("montre l'objectif atteint avec une barre pleine", () => {
    render(
      <RaidBossBanner
        {...regional}
        currentHp={0}
        maxHp={250_000}
        status="completed"
        endsIn="Objectif collectif atteint · Nouveau défi dans 2 j 3 h"
      />,
    );

    const { track, fill } = progressBar("Bretagne");
    expect(track).toHaveAttribute("aria-valuenow", "100");
    expect(plain(track.getAttribute("aria-valuetext"))).toBe(
      "250 000 points sur 250 000 (100 %)",
    );
    expect(fill).toHaveStyle({ width: "100%" });
    expect(screen.getByText("100 %")).toBeInTheDocument();
    // Sa classe garde l'échéance en minuscules (RaidBossBanner.css).
    expect(
      screen.getByText(
        "Objectif collectif atteint · Nouveau défi dans 2 j 3 h",
      ),
    ).toHaveClass("sq-raid-boss-deadline");
  });

  it("nomme la barre avec le nom rogné du défi, sinon « Progression collective »", () => {
    render(
      <>
        <RaidBossBanner {...regional} name="  Bretagne  " />
        <RaidBossBanner {...regional} name="   " />
      </>,
    );

    expect(
      screen.getByRole("progressbar", {
        name: "Progression collective : Bretagne",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Progression collective" }),
    ).toBeInTheDocument();
  });

  it("n'embarque aucune illustration : la portée donne la couleur et le badge", () => {
    render(
      <>
        <RaidBossBanner {...regional} />
        <RaidBossBanner {...regional} name="France" scope="national" />
        <RaidBossBanner
          {...regional}
          name="Dragon des forêts"
          scope="national"
        />
        <RaidBossBanner {...regional} name="Semaine du vélo" scope={null} />
      </>,
    );

    for (const title of [
      "Bretagne",
      "France",
      "Dragon des forêts",
      "Semaine du vélo",
    ]) {
      const element = card(title);
      expect(element).not.toHaveClass("sq-raid-boss-card--illustrated");
      expect(element).not.toHaveClass("sq-raid-boss-card--forest-dragon");
      expect(element.style.getPropertyValue("--raid-artwork")).toBe("");
      expect(element.querySelector(".sq-raid-boss-emblem")).not.toBeNull();
    }
    expect(card("France")).toHaveClass("sq-raid-boss-card--national");
    expect(within(card("France")).getByText("National")).toBeInTheDocument();
    expect(card("Semaine du vélo")).toHaveClass("sq-raid-boss-card--event");
    expect(
      within(card("Semaine du vélo")).getByText("Événement"),
    ).toBeInTheDocument();
  });

  it("affiche l'image téléversée par l'administration", () => {
    const imageUrl = "https://api.example.test/api/raids/r1/image?v=1";
    render(<RaidBossBanner {...regional} imageUrl={imageUrl} />);

    const element = card("Bretagne");
    expect(element).toHaveClass("sq-raid-boss-card--illustrated");
    expect(element.style.getPropertyValue("--raid-artwork")).toBe(
      `url("${imageUrl}")`,
    );
    expect(element.querySelector(".sq-raid-boss-emblem")).toBeNull();
  });

  it("ne parle plus de boss ni de points de vie, sans bouton d'action", () => {
    render(<RaidBossBanner {...regional} />);

    expect(
      screen.queryByText(/\bPV\b|points de vie|raid|boss/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
