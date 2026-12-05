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
});
