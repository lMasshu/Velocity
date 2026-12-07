import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import AbbreviatedText from "./AbbreviatedText";

describe("AbbreviatedText", () => {
  it("affiche l'abréviation et la fait lire en toutes lettres", () => {
    render(
      <>
        <button type="button" aria-describedby="gain">
          Ouvrir la sortie
        </button>
        <p id="gain">
          <AbbreviatedText short="+31 pts" long="+31 points de progression" />
        </p>
      </>,
    );

    expect(screen.getByText("+31 pts")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("+31 points de progression")).toHaveClass(
      "sq-visually-hidden",
    );
    // Un lecteur d'écran n'entend que la forme longue, jamais « pts ».
    expect(
      screen.getByRole("button", { name: "Ouvrir la sortie" }),
    ).toHaveAccessibleDescription("+31 points de progression");
  });

  it("dans un lien nommé par aria-label, la forme longue passe par aria-describedby", () => {
    render(
      <a
        href="/activites/course-1"
        aria-label="Dernière sortie"
        aria-describedby="gain-course-1"
      >
        <span id="gain-course-1">
          <AbbreviatedText short="+31 pts" long="+31 points de progression" />
        </span>
      </a>,
    );

    // L'aria-label remplace le contenu : « pts » ne forme jamais le nom du lien,
    // et la forme longue n'est lue que par la description.
    const link = screen.getByRole("link", { name: "Dernière sortie" });
    expect(link).toHaveAccessibleDescription("+31 points de progression");
  });
});
