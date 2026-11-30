import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import ScrollRail from "./ScrollRail";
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
