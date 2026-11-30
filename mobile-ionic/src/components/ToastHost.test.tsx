import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ToastHost from "./ToastHost";
import { useToasts } from "../hooks/useToasts";

function Trigger() {
  const { showToast } = useToasts();
  return (
    <button
      onClick={() => {
        for (let i = 1; i <= 4; i++) showToast({ message: `Toast ${i}` });
      }}
    >
      Notify
    </button>
  );
}
afterEach(() => vi.useRealTimers());
it("shows newest first, queues the fourth and times it only when visible", () => {
  vi.useFakeTimers();
  render(
    <ToastHost>
      <Trigger />
    </ToastHost>,
  );
  fireEvent.click(screen.getByText("Notify"));
  expect(screen.getAllByRole("status").map((el) => el.textContent)).toEqual([
    "Toast 3",
    "Toast 2",
    "Toast 1",
  ]);
  expect(screen.queryByText("Toast 4")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Fermer Toast 2" }));
  expect(screen.getAllByRole("status")[0]).toHaveTextContent("Toast 4");
  act(() => {
    vi.advanceTimersByTime(4000);
  });
  expect(screen.queryAllByRole("status")).toHaveLength(0);
});
it("pauses notifications behind blocking overlays", () => {
  vi.useFakeTimers();
  render(
    <ToastHost>
      <Trigger />
    </ToastHost>,
  );
  act(() => {
    document.dispatchEvent(
      new CustomEvent("ionModalWillPresent", { bubbles: true }),
    );
  });
  fireEvent.click(screen.getByText("Notify"));
  expect(screen.getByText("Toast 1")).not.toBeVisible();
  act(() => {
    vi.advanceTimersByTime(10000);
    document.dispatchEvent(
      new CustomEvent("ionModalDidDismiss", { bubbles: true }),
    );
  });
  expect(screen.getByText("Toast 1")).toBeInTheDocument();
});
