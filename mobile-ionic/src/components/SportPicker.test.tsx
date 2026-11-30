import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import SportPicker from "./SportPicker";

describe("SportPicker", () => {
  it("propose les cinq sports et signale celui qui est choisi", () => {
    render(<SportPicker value="bike" onChange={vi.fn()} />);
    const group = screen.getByRole("radiogroup", { name: "Sport" });
    expect(group).toBeInTheDocument();
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual([
      "Course",
      "Marche",
      "Randonnée",
      "Vélo",
      "Natation",
    ]);
    expect(screen.getByRole("radio", { name: "Vélo" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("change de sport au clic et aux flèches du clavier", () => {
    const onChange = vi.fn();
    render(<SportPicker value="run" onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: "Marche" }));
    expect(onChange).toHaveBeenLastCalledWith("walk");

    fireEvent.keyDown(screen.getByRole("radio", { name: "Course" }), {
      key: "ArrowLeft",
    });
    expect(onChange).toHaveBeenLastCalledWith("swim");
  });

  it("peut être désactivé pendant une course", () => {
    render(<SportPicker value="run" onChange={vi.fn()} disabled />);
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toBeDisabled();
    }
  });
});
