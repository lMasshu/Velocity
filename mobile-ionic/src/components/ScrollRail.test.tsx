import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import ScrollRail, { elasticOffset } from "./ScrollRail";
it("does not advertise more content when all options fit", () => {
  render(
    <ScrollRail aria-label="Options">
      <button>Une option</button>
    </ScrollRail>,
  );
  expect(
    screen.queryByRole("button", { name: "Voir la suite des options" }),
  ).not.toBeInTheDocument();
});

it("amortit l'étirement d'un rail tiré au-delà de son bord", () => {
  expect(elasticOffset(0)).toBe(0);
  // Le rail suit le doigt, mais moins vite.
  expect(elasticOffset(40)).toBeGreaterThan(0);
  expect(elasticOffset(40)).toBeLessThan(40);
  // La résistance augmente : on approche de la butée sans l'atteindre.
  expect(elasticOffset(200)).toBeGreaterThan(elasticOffset(40));
  expect(elasticOffset(200)).toBeLessThan(72);
  // Tirer de l'autre côté étire dans l'autre sens, autant.
  expect(elasticOffset(-40)).toBe(-elasticOffset(40));
});
