import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import QuestTracePreview from "./QuestTracePreview";

const coordinates: [number, number][] = [
  [2.3, 48.8],
  [2.4, 48.9],
];

describe("QuestTracePreview component", () => {
  it("annonce le tracé seulement quand il dispose de coordonnées", () => {
    const { rerender } = render(
      <QuestTracePreview distanceKm={6} elevationMeters={42} />,
    );
    expect(
      screen.queryByRole("img", { name: /tracé/i }),
    ).not.toBeInTheDocument();
    rerender(
      <QuestTracePreview
        distanceKm={6}
        elevationMeters={42}
        coordinates={coordinates}
      />,
    );
    expect(screen.getByRole("img", { name: /tracé/i })).toBeInTheDocument();
  });

  it("écrit la distance du tracé à la française, sans parler de quête", () => {
    const { rerender } = render(
      <QuestTracePreview
        distanceKm={6.234}
        elevationMeters={42}
        coordinates={coordinates}
      />,
    );
    expect(
      screen.getByRole("img", { name: "Tracé de 6,2 kilomètres" }),
    ).toBeInTheDocument();

    rerender(
      <QuestTracePreview
        distanceKm={1.5}
        elevationMeters={42}
        coordinates={coordinates}
      />,
    );
    expect(
      screen.getByRole("img", { name: "Tracé de 1,5 kilomètre" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: /quête/i }),
    ).not.toBeInTheDocument();
  });

  it("renders SVG route preview with distance and elevation gain", () => {
    render(
      <QuestTracePreview
        distanceKm={6.2}
        elevationMeters={145}
        durationMinutes={40}
      />,
    );
    expect(screen.getByTestId("quest-trace-svg")).toBeInTheDocument();
    expect(screen.getByText(/145 m D\+/i)).toBeInTheDocument();
  });

  it("sépare les milliers du dénivelé", () => {
    render(<QuestTracePreview distanceKm={42} elevationMeters={1234} />);
    expect(screen.getByText("1 234 m D+")).toBeInTheDocument();
  });
});
