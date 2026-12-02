import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ActivityTrace from "./ActivityTrace";
import {
  projectMapTrace,
  projectTrace,
  type TracePoint,
} from "../services/traceProjection";

describe("projectTrace", () => {
  it("ignore les coordonnées non numériques pour le cadrage cartographique", () => {
    const invalid = [null, 48.85] as unknown as TracePoint;
    expect(projectMapTrace([invalid, [2.3, 48.85]])).toBeNull();
  });

  it("place le tracé dans le cadre, nord en haut", () => {
    // Trajet vers le nord-est
    const points = projectTrace([
      [2.3, 48.85],
      [2.31, 48.86],
    ])!;
    expect(points).toHaveLength(2);
    for (const [x, y] of points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(300);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(96);
    }
    const [start, end] = points;
    expect(end[0]).toBeGreaterThan(start[0]); // vers l'est = vers la droite
    expect(end[1]).toBeLessThan(start[1]); // vers le nord = vers le haut
  });

  it("ne déforme pas : un carré GPS reste à peu près carré à l'écran", () => {
    const lat = 49.9;
    const dLat = 0.01;
    const dLng = dLat / Math.cos((lat * Math.PI) / 180);
    const points = projectTrace([
      [2.3, lat],
      [2.3 + dLng, lat],
      [2.3 + dLng, lat + dLat],
    ])!;
    const width = Math.abs(points[1][0] - points[0][0]);
    const height = Math.abs(points[2][1] - points[1][1]);
    expect(width / height).toBeCloseTo(1, 1);
  });

  it("échantillonne une longue sortie et garde le point d'arrivée", () => {
    const long: TracePoint[] = Array.from({ length: 2000 }, (_, i) => [
      2.3 + i * 0.0001,
      48.85 + Math.sin(i / 100) * 0.001,
    ]);
    const points = projectTrace(long)!;
    expect(points.length).toBeLessThanOrEqual(201);
    // Trajet vers l'est : le dernier point dessiné est le plus à droite (l'arrivée est conservée).
    expect(points.at(-1)![0]).toBe(Math.max(...points.map(([x]) => x)));
  });

  it("rien à dessiner sans au moins deux points valides", () => {
    expect(projectTrace([])).toBeNull();
    expect(projectTrace([[2.3, 48.85]])).toBeNull();
    expect(
      projectTrace([
        [Number.NaN, 48.85],
        [2.3, 120],
      ]),
    ).toBeNull();
    expect(
      projectTrace([
        [2.3, 48.85],
        [2.3, 48.85],
      ]),
    ).toBeNull();
  });
});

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
