import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import QuestTracePreview from "./QuestTracePreview";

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
        coordinates={[
          [2.3, 48.8],
          [2.4, 48.9],
        ]}
      />,
    );
    expect(screen.getByRole("img", { name: /tracé/i })).toBeInTheDocument();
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
});
