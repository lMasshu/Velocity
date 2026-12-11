import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ActivityTrace from "./ActivityTrace";
import type { TracePoint, TraceVariant } from "../services/traceProjection";

describe("ActivityTrace", () => {
  it("affiche un fond sans envoyer la géométrie à Mapbox", () => {
    vi.stubEnv("VITE_MAPBOX_TOKEN", "pk.test");
    try {
      const { container, rerender } = render(
        <ActivityTrace
          coordinates={[
            [2.3, 48.85],
            [2.4, 48.9],
          ]}
          label="Sortie"
        />,
      );
      const image = container.querySelector("img");
      expect(image?.getAttribute("src")).toMatch(/\/static\/[-\d.,]+\/640x256/);
      expect(image).toHaveAttribute("loading", "lazy");
      fireEvent.error(image!);
      expect(container.querySelector("img")).toBeNull();
      expect(screen.getByRole("img", { name: "Sortie" })).toBeVisible();
      rerender(
        <ActivityTrace
          coordinates={[
            [2.4, 48.9],
            [2.4, 49],
          ]}
          label="Sortie"
        />,
      );
      expect(container.querySelector("img")).toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("dessine le tracé avec un départ et une arrivée", () => {
    const { container } = render(
      <ActivityTrace
        coordinates={[
          [2.3, 48.85],
          [2.31, 48.86],
          [2.32, 48.855],
        ]}
        label="Tracé de la sortie"
      />,
    );
    expect(
      screen.getByRole("img", { name: "Tracé de la sortie" }),
    ).toBeInTheDocument();
    expect(
      container.querySelector("polyline")?.getAttribute("points")?.split(" "),
    ).toHaveLength(3);
    expect(container.querySelectorAll("circle")).toHaveLength(2);
  });

  it("n'affiche rien sans tracé (sortie importée d'une montre, par exemple)", () => {
    const { container } = render(
      <ActivityTrace coordinates={[]} label="Tracé" />,
    );
    expect(container.firstChild).toBeNull();
  });
});

describe("ActivityTrace en portions (détail d'une sortie)", () => {
  const visible: TracePoint[] = [
    [2.3, 49.9],
    [2.31, 49.91],
    [2.32, 49.9],
  ];
  const beforePause: TracePoint[] = [
    [2.29, 49.895],
    [2.3, 49.9],
  ];

  it("préfère les portions aux coordonnées et trace chacune à part", () => {
    const { container } = render(
      <ActivityTrace
        coordinates={[
          [0, 0],
          [1, 1],
        ]}
        portions={[{ points: beforePause }, { points: visible }]}
        label="Tracé de la sortie"
      />,
    );

    expect(
      screen.getByRole("img", { name: "Tracé de la sortie" }),
    ).toBeInTheDocument();
    const lines = container.querySelectorAll(".sq-activity-trace-line");
    expect(
      Array.from(
        lines,
        (line) => line.getAttribute("points")?.split(" ").length,
      ),
    ).toEqual([2, 3]);
    expect(
      container.querySelectorAll(".sq-activity-trace-outline"),
    ).toHaveLength(2);
  });

  it("passe en grande carte pour le détail", () => {
    vi.stubEnv("VITE_MAPBOX_TOKEN", "pk.test");
    try {
      const { container } = render(
        <ActivityTrace
          portions={[{ points: visible }]}
          variant="hero"
          label="Tracé de la sortie"
        />,
      );

      expect(container.firstChild).toHaveClass(
        "sq-activity-preview",
        "sq-activity-preview--hero",
      );
      expect(container.querySelector("img")?.getAttribute("src")).toMatch(
        /\/static\/[-\d.,]+\/640x400@2x/,
      );
      expect(container.querySelector("svg")).toHaveAttribute(
        "viewBox",
        "0 0 640 400",
      );
      expect(container.firstChild).toHaveStyle({ aspectRatio: "640 / 400" });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("donne à la carte les proportions de son image et de son tracé", () => {
    vi.stubEnv("VITE_MAPBOX_TOKEN", "pk.test");
    try {
      const frames: [TraceVariant, number, number][] = [
        ["card", 640, 256],
        ["hero", 640, 400],
        ["pinned", 640, 280],
      ];

      for (const [variant, width, height] of frames) {
        const { container, unmount } = render(
          <ActivityTrace
            portions={[{ points: visible }]}
            variant={variant}
            label="Tracé de la sortie"
          />,
        );

        expect(container.firstChild).toHaveStyle({
          aspectRatio: `${width} / ${height}`,
        });
        expect(container.querySelector("img")?.getAttribute("src")).toContain(
          `/${width}x${height}@2x`,
        );
        expect(container.querySelector("svg")).toHaveAttribute(
          "viewBox",
          `0 0 ${width} ${height}`,
        );
        unmount();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("éclaircit le trait sur une carte sombre, pas sur le fond uni", () => {
    vi.stubEnv("VITE_MAPBOX_TOKEN", "pk.test");
    localStorage.setItem("stride_map_theme", "dark");
    try {
      const { container } = render(
        <ActivityTrace portions={[{ points: visible }]} label="Tracé" />,
      );
      const preview = container.firstChild;

      expect(container.querySelector("img")?.getAttribute("src")).toContain(
        "/dark-v11/",
      );
      expect(preview).toHaveClass("sq-activity-preview--dark-map");

      fireEvent.error(container.querySelector("img")!);
      expect(preview).not.toHaveClass("sq-activity-preview--dark-map");
    } finally {
      localStorage.removeItem("stride_map_theme");
      vi.unstubAllEnvs();
    }
  });

  it("place le curseur des graphiques avec la même caméra que le tracé", () => {
    const { container, rerender } = render(
      <ActivityTrace
        portions={[{ points: visible }]}
        cursor={visible[2]}
        label="Tracé"
      />,
    );
    const cursor = container.querySelector(".sq-activity-trace-cursor");
    const end = container.querySelector(".sq-activity-trace-end");

    expect(cursor).toHaveAttribute("cx", end?.getAttribute("cx"));
    expect(cursor).toHaveAttribute("cy", end?.getAttribute("cy"));

    rerender(
      <ActivityTrace
        portions={[{ points: visible }]}
        cursor={null}
        label="Tracé"
      />,
    );
    expect(container.querySelector(".sq-activity-trace-cursor")).toBeNull();
  });

  it("n'affiche rien sans portion d'au moins deux points, même avec des coordonnées", () => {
    const { container } = render(
      <ActivityTrace
        coordinates={visible}
        portions={[{ points: [[2.3, 49.9]] }, { points: [[2.4, 49.9]] }]}
        label="Tracé"
      />,
    );

    expect(container.firstChild).toBeNull();
  });
});
