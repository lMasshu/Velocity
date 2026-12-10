import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import ActivityCharts from "./ActivityCharts";
import type { ChartPoint } from "../services/chartGeometry";

/** Allure de 5'12"/km, exprimée en m/s. */
const PACE_5_12 = 1000 / 312;

/** Course de 5 km : un point tous les 50 m, une coupure GPS à mi-parcours. */
const run: ChartPoint[] = Array.from({ length: 101 }, (_, index) => ({
  meters: index * 50,
  altitudeMeters: 100 + index * 0.25,
  speedMetersPerSecond: PACE_5_12,
  portion: index < 50 ? 0 : 1,
}));

interface HarnessProps {
  points?: ChartPoint[];
  activityType?: string;
  initialCursor?: number | null;
  totalMeters?: number;
}

/** La page détient le curseur, partagé avec la carte. */
function Harness({
  points = run,
  activityType = "run",
  initialCursor = null,
  totalMeters,
}: HarnessProps) {
  const [cursor, setCursor] = useState<number | null>(initialCursor);
  return (
    <ActivityCharts
      points={points}
      activityType={activityType}
      cursorMeters={cursor}
      onCursorChange={setCursor}
      totalMeters={totalMeters}
    />
  );
}

/** jsdom n'a pas de PointerEvent : un MouseEvent porte la position et le type. */
function pointer(type: string, clientX: number, pointerType = "mouse") {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: pointerType },
  });
  return event;
}

/** jsdom n'a pas de mise en page : la zone de tracé fait 200 px à partir de x = 100. */
function sliderWithLayout() {
  const slider = screen.getByRole("slider", { name: "Position sur la sortie" });
  slider.getBoundingClientRect = () => new DOMRect(100, 0, 200, 240);
  return slider;
}

describe("ActivityCharts", () => {
  it("empile l'altitude et l'allure sur un axe des distances commun", () => {
    render(<Harness />);

    const [altitude, pace] = screen.getAllByRole("figure");
    expect(within(altitude).getByText("Altitude")).toBeInTheDocument();
    expect(within(altitude).getByText("(m)")).toBeInTheDocument();
    expect(within(pace).getByText("Allure")).toBeInTheDocument();
    expect(within(pace).getByText("(min/km)")).toBeInTheDocument();
    expect(altitude.querySelector(".sq-activity-chart-area")).not.toBeNull();
    expect(
      pace.querySelector(".sq-activity-chart-line")?.getAttribute("d"),
    ).toMatch(/^M[^M]*$/); // Une seule courbe, même d'une portion à l'autre.

    for (const label of ["0 km", "2,5 km", "5 km"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    const paceLabels = within(pace)
      .getAllByText(/^\d+'\d\d"$/)
      .map((label) => label.textContent);
    expect(paceLabels).toEqual([`4'55"`, `5'30"`]);
    expect(
      screen.getByText("Glisser sur les graphiques pour lire les valeurs"),
    ).toBeInTheDocument();
  });

  it("affiche la vitesse en km/h pour le vélo", () => {
    render(<Harness activityType="bike" />);

    const [, speed] = screen.getAllByRole("figure");
    expect(within(speed).getByText("Vitesse")).toBeInTheDocument();
    expect(within(speed).getByText("(km/h)")).toBeInTheDocument();
  });

  it("omet un graphique sans aucune valeur", () => {
    render(
      <Harness
        points={run.map((point) => ({ ...point, speedMetersPerSecond: null }))}
      />,
    );

    expect(screen.getAllByRole("figure")).toHaveLength(1);
    expect(screen.queryByText("Allure")).not.toBeInTheDocument();
  });

  it("n'affiche rien sans altitude ni vitesse", () => {
    const { container } = render(
      <Harness
        points={run.map((point) => ({
          ...point,
          altitudeMeters: null,
          speedMetersPerSecond: null,
        }))}
      />,
    );

    expect(container.firstChild).toBeNull();
  });

  it("décrit la position du curseur et l'affiche au-dessus des graphiques", () => {
    const { container } = render(<Harness initialCursor={2450} />);

    const slider = screen.getByRole("slider", {
      name: "Position sur la sortie",
    });
    expect(slider).toHaveAttribute("aria-valuenow", "2450");
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      `2,45 km, altitude 112 m, allure 5'12"/km`,
    );
    expect(screen.getByText("2,45 km")).toBeInTheDocument();
    expect(screen.getByText("112 m")).toBeInTheDocument();
    expect(screen.getByText(`5'12"/km`)).toBeInTheDocument();
    expect(
      container.querySelectorAll(".sq-activity-chart-crosshair"),
    ).toHaveLength(2);
    expect(container.querySelectorAll(".sq-activity-chart-dot")).toHaveLength(
      2,
    );
  });

  it("prolonge l'axe jusqu'à la distance totale de la sortie", () => {
    // Le dernier point des graphiques (5 000 m) est en deçà de la fin de la série.
    const { container } = render(<Harness totalMeters={5060} />);
    const slider = screen.getByRole("slider", {
      name: "Position sur la sortie",
    });

    const axis = container.querySelector(".sq-activity-charts-axis");
    expect(
      Array.from(axis?.children ?? [], (tick) => tick.textContent),
    ).toEqual(["0 km", "2,5 km", "5,1 km"]);
    expect(slider).toHaveAttribute("aria-valuemax", "5060");

    fireEvent.keyDown(slider, { key: "End" });
    expect(slider).toHaveAttribute("aria-valuenow", "5060");
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      `5,06 km, altitude 125 m, allure 5'12"/km`,
    );
    const crosshairs = container.querySelectorAll<HTMLElement>(
      ".sq-activity-chart-crosshair",
    );
    expect(Array.from(crosshairs, (line) => line.style.left)).toEqual([
      "100%",
      "100%",
    ]);

    // Les courbes suivent le même axe : elles s'arrêtent avant le bord.
    const [altitude] = screen.getAllByRole("figure");
    expect(
      altitude.querySelector(".sq-activity-chart-line")?.getAttribute("d"),
    ).toMatch(/L98\.81 [\d.]+$/);
  });

  it("se pilote au clavier : flèches de 1 %, Début, Fin et Échap", () => {
    render(<Harness />);
    const slider = screen.getByRole("slider", {
      name: "Position sur la sortie",
    });

    expect(slider).toHaveAttribute("tabindex", "0");
    expect(slider).toHaveAttribute("aria-valuemin", "0");
    expect(slider).toHaveAttribute("aria-valuemax", "5000");
    expect(slider).toHaveAttribute("aria-valuetext", "Aucun point choisi");

    expect(fireEvent.keyDown(slider, { key: "ArrowRight" })).toBe(false);
    expect(slider).toHaveAttribute("aria-valuenow", "50");
    fireEvent.keyDown(slider, { key: "ArrowUp" });
    expect(slider).toHaveAttribute("aria-valuenow", "100");
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider).toHaveAttribute("aria-valuenow", "50");

    fireEvent.keyDown(slider, { key: "End" });
    expect(slider).toHaveAttribute("aria-valuenow", "5000");
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      `5,00 km, altitude 125 m, allure 5'12"/km`,
    );
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuenow", "5000");

    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider).toHaveAttribute("aria-valuenow", "0");
    fireEvent.keyDown(slider, { key: "ArrowDown" });
    expect(slider).toHaveAttribute("aria-valuenow", "0");

    expect(fireEvent.keyDown(slider, { key: "Escape" })).toBe(false);
    expect(slider).toHaveAttribute("aria-valuetext", "Aucun point choisi");
    expect(fireEvent.keyDown(slider, { key: "Escape" })).toBe(true);
    expect(fireEvent.keyDown(slider, { key: "a" })).toBe(true);
  });

  it("suit la souris et efface le curseur quand elle quitte les graphiques", () => {
    render(<Harness />);
    const slider = sliderWithLayout();
    slider.setPointerCapture = vi.fn();

    fireEvent(slider, pointer("pointerdown", 150));
    expect(slider.setPointerCapture).toHaveBeenCalledWith(1);
    expect(slider).toHaveAttribute("aria-valuenow", "1250");

    fireEvent(slider, pointer("pointermove", 400));
    expect(slider).toHaveAttribute("aria-valuenow", "5000");
    fireEvent(slider, pointer("pointerup", 400));

    fireEvent(slider, pointer("pointermove", 200));
    expect(slider).toHaveAttribute("aria-valuenow", "2500");

    fireEvent.pointerLeave(slider);
    expect(slider).toHaveAttribute("aria-valuetext", "Aucun point choisi");
  });

  it("au doigt, garde la lecture après le glissé et l'efface si la page défile", () => {
    render(<Harness />);
    const slider = sliderWithLayout();

    fireEvent(slider, pointer("pointerdown", 100, "touch"));
    fireEvent(slider, pointer("pointermove", 250, "touch"));
    fireEvent(slider, pointer("pointerup", 250, "touch"));
    fireEvent(slider, pointer("pointerout", 250, "touch"));
    expect(slider).toHaveAttribute("aria-valuenow", "3750");

    fireEvent(slider, pointer("pointerdown", 150, "touch"));
    fireEvent(slider, pointer("pointercancel", 150, "touch"));
    expect(slider).toHaveAttribute("aria-valuetext", "Aucun point choisi");
  });
});
