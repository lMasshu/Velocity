import { describe, expect, it } from "vitest";
import { typingText } from "./typingText";

describe("typingText", () => {
  it("ne dit rien sans personne", () => {
    expect(typingText([])).toBeNull();
  });

  it("nomme un joueur, ou « Un membre » s'il est introuvable", () => {
    expect(typingText(["Léa"])).toBe("Léa écrit…");
    expect(typingText([null])).toBe("Un membre écrit…");
  });

  it("nomme deux membres, puis passe à « Plusieurs membres »", () => {
    expect(typingText(["Léa", "Hugo"])).toBe("Léa et Hugo écrivent…");
    expect(typingText(["Léa", null])).toBe("Plusieurs membres écrivent…");
    expect(typingText(["Léa", "Hugo", "Max"])).toBe(
      "Plusieurs membres écrivent…",
    );
  });
});
