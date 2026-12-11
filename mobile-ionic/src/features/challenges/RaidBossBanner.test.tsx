import { fireEvent, render, screen, within } from "@testing-library/react";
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
    // L'objectif n'est donné qu'une fois, sous la barre.
    expect(screen.queryByText(/Objectif commun/)).not.toBeInTheDocument();
    expect(
      screen.getByText("Ta contribution : 1 234 points"),
    ).toBeInTheDocument();
    expect(screen.getByText("Fin dans 3 j 14 h")).toBeInTheDocument();
    expect(screen.getByText("En cours")).toBeInTheDocument();
    // La portée est donnée par l'intertitre de la section, pas par la carte.
    expect(screen.queryByText("Régional")).not.toBeInTheDocument();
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
        endsIn="Nouveau défi dans 2 j 3 h"
      />,
    );

    const { track, fill } = progressBar("Bretagne");
    expect(track).toHaveAttribute("aria-valuenow", "100");
    expect(plain(track.getAttribute("aria-valuetext"))).toBe(
      "250 000 points sur 250 000 (100 %)",
    );
    expect(fill).toHaveStyle({ width: "100%" });
    expect(screen.getByText("100 %")).toBeInTheDocument();
    expect(screen.getByText("Objectif collectif atteint")).toBeInTheDocument();
    expect(screen.getByText("Nouveau défi dans 2 j 3 h")).toBeInTheDocument();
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

  it("distingue chaque état par son texte et son icône", () => {
    render(
      <>
        <RaidBossBanner {...regional} name="A" status="active" />
        <RaidBossBanner {...regional} name="B" status="completed" />
        <RaidBossBanner {...regional} name="C" status="settling" />
        <RaidBossBanner {...regional} name="D" status="expired" />
      </>,
    );

    const states = [
      ["A", "En cours"],
      ["B", "Objectif collectif atteint"],
      ["C", "Résultat en attente"],
      ["D", "Objectif non atteint"],
    ];
    const icons = new Set<string | null>();
    for (const [title, label] of states) {
      const badge = within(card(title)).getByText(label);
      const icon = badge.querySelector("ion-icon");
      expect(icon).not.toBeNull();
      icons.add(icon?.getAttribute("icon") ?? null);
    }
    expect(icons.size).toBe(4);
  });

  it("sans image, montre la silhouette du territoire d'un défi national ou régional", () => {
    render(
      <>
        <RaidBossBanner {...regional} regionCode="53" />
        <RaidBossBanner {...regional} name="France" scope="national" />
      </>,
    );

    const bretagne = card("Bretagne").querySelector(
      "svg.sq-raid-boss-territory",
    );
    expect(bretagne).toHaveAttribute("data-territory", "53");
    expect(bretagne).toHaveAttribute("aria-hidden", "true");
    // La région ressort, ses régions voisines et les pays limitrophes la situent.
    expect(
      bretagne?.querySelectorAll(".sq-raid-boss-territory-main"),
    ).toHaveLength(1);
    expect(
      bretagne?.querySelectorAll(".sq-raid-boss-territory-other"),
    ).toHaveLength(23);

    const france = card("France").querySelector("svg.sq-raid-boss-territory");
    expect(france).toHaveAttribute("data-territory", "national");
    expect(card("France")).toHaveClass(
      "sq-raid-boss-card--national",
      "sq-raid-boss-card--illustrated",
    );
    expect(card("France").querySelector("img")).toBeNull();
  });

  it("sans image ni territoire connu, n'affiche aucune bannière", () => {
    render(
      <>
        <RaidBossBanner {...regional} />
        <RaidBossBanner {...regional} name="Ailleurs" regionCode="99" />
        <RaidBossBanner {...regional} name="Semaine du vélo" scope={null} />
      </>,
    );

    for (const title of ["Bretagne", "Ailleurs", "Semaine du vélo"]) {
      const element = card(title);
      expect(element).not.toHaveClass("sq-raid-boss-card--illustrated");
      expect(element.querySelector(".sq-raid-boss-artwork")).toBeNull();
    }
    expect(card("Semaine du vélo")).toHaveClass("sq-raid-boss-card--event");
  });

  it("place l'image téléversée en bannière décorative, retirée si elle échoue", () => {
    const imageUrl = "https://api.example.test/api/raids/r1/image?v=1";
    render(<RaidBossBanner {...regional} imageUrl={imageUrl} />);

    const element = card("Bretagne");
    expect(element).toHaveClass("sq-raid-boss-card--illustrated");
    const image = element.querySelector("img");
    expect(image).toHaveAttribute("src", imageUrl);
    expect(image).toHaveAttribute("alt", "");
    expect(image).toHaveAttribute("loading", "lazy");
    // La bannière précède le titre.
    expect(element.firstElementChild).toBe(image);

    fireEvent.error(image!);
    expect(element.querySelector("img")).toBeNull();
    expect(element).not.toHaveClass("sq-raid-boss-card--illustrated");
  });

  it("ne parle plus de boss ni de points de vie, sans bouton d'action", () => {
    render(<RaidBossBanner {...regional} />);

    expect(
      screen.queryByText(/\bPV\b|points de vie|raid|boss/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
