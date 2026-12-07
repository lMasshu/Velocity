import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ActivityBestEfforts from "./ActivityBestEfforts";
import type { ActivityBestEffort } from "../services/activityAnalysis";

const EFFORTS: ActivityBestEffort[] = [
  { meters: 400, label: "400 m", seconds: 92 },
  { meters: 1000, label: "1 km", seconds: 245 },
  { meters: 21_097.5, label: "Semi-marathon", seconds: 5900 },
];

describe("ActivityBestEfforts", () => {
  it("n'affiche rien sans effort", () => {
    const { container } = render(
      <ActivityBestEfforts efforts={[]} activityType="run" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("présente les efforts dans sa propre carte, titrée « Meilleurs efforts »", () => {
    render(<ActivityBestEfforts efforts={EFFORTS} activityType="run" />);

    const region = screen.getByRole("region", { name: "Meilleurs efforts" });
    expect(region).toHaveClass("sq-card", "sq-detail-section");
    expect(
      within(region).getByRole("heading", {
        level: 2,
        name: "Meilleurs efforts",
      }),
    ).toBeInTheDocument();
    expect(within(region).getAllByRole("listitem")).toHaveLength(3);
  });

  it("donne pour chaque distance le temps compact et l'allure de l'effort", () => {
    render(<ActivityBestEfforts efforts={EFFORTS} activityType="run" />);

    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual([
      `400 m en 1:32, soit 3'50"/km`,
      `1 km en 4:05, soit 4'05"/km`,
      `Semi-marathon en 1:38:20, soit 4'40"/km`,
    ]);
  });

  it("réserve les mots de liaison aux lecteurs d'écran", () => {
    render(<ActivityBestEfforts efforts={EFFORTS} activityType="trail" />);

    const connectors = screen.getAllByText(/^(en|, soit)$/);
    expect(connectors).toHaveLength(6);
    for (const connector of connectors) {
      expect(connector).toHaveClass("sq-visually-hidden");
    }
    expect(screen.getByText("1:38:20")).not.toHaveClass("sq-visually-hidden");
  });
});
