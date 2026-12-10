import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import WorkoutMapHud from "./WorkoutMapHud";

it("lifts and follows a drag, then restores its position on cancellation", () => {
  const { container } = render(
    <WorkoutMapHud metrics="Distance" actions="Pause" />,
  );
  const handle = screen.getByRole("button", { name: "Replier les métriques" });
  handle.setPointerCapture = () => {};
  handle.releasePointerCapture = () => {};
  function pointer(type: string, clientY: number) {
    const event = new MouseEvent(type, { bubbles: true, clientY });
    Object.defineProperties(event, {
      pointerId: { value: 1 },
      isPrimary: { value: true },
    });
    fireEvent(handle, event);
  }
  pointer("pointerdown", 100);
  pointer("pointermove", 151);
  const hud = container.querySelector<HTMLElement>(".sq-workout-hud");
  expect(hud).toHaveClass("is-dragging");
  expect(hud?.style.transform).toBe("translateY(51px)");
  pointer("pointercancel", 151);
  expect(hud).not.toHaveClass("is-dragging");
  expect(hud?.style.transform).toBe("");
  expect(screen.getByText("Distance")).toBeVisible();
});
it("collapses metrics with the keyboard control while preserving workout actions", () => {
  render(
    <WorkoutMapHud
      metrics={<p>Distance</p>}
      actions={<button>Pause</button>}
    />,
  );
  const handle = screen.getByRole("button", { name: "Replier les métriques" });
  fireEvent.click(handle);
  expect(screen.getByText("Distance")).not.toBeVisible();
  expect(screen.getByText("Pause")).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Déplier les métriques" }),
  );
  expect(screen.getByText("Distance")).toBeVisible();
});
