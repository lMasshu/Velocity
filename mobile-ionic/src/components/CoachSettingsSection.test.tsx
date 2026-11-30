import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import CoachSettingsSection from "./CoachSettingsSection";
import { apiClient } from "../services/apiClient";

afterEach(() => vi.restoreAllMocks());
describe("Coach settings loading and disclosure", () => {
  it("keeps the same heading and a skeleton until preferences arrive", async () => {
    let finish!: (value: {
      coachEnabled: boolean;
      coachGoal: "casual";
    }) => void;
    vi.spyOn(apiClient, "getCoachSettings").mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { container } = render(<CoachSettingsSection />);
    expect(screen.getByText("Maître de Guilde (Coach IA)")).toBeInTheDocument();
    expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    finish({ coachEnabled: true, coachGoal: "casual" });
    await waitFor(() =>
      expect(
        container.querySelector('[aria-busy="true"]'),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Objectifs sportifs" }));
    expect(screen.getByRole("radiogroup")).toBeInTheDocument();
  });
  it("offers a retry after failing to load preferences", async () => {
    vi.spyOn(apiClient, "getCoachSettings")
      .mockRejectedValueOnce(new Error("Hors ligne"))
      .mockResolvedValue({ coachEnabled: false, coachGoal: "casual" });
    render(<CoachSettingsSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    await waitFor(() =>
      expect(screen.queryByText("Hors ligne")).not.toBeInTheDocument(),
    );
  });

  it("shows the saved goal and allows choosing a new one", async () => {
    vi.spyOn(apiClient, "getCoachSettings").mockResolvedValue({
      coachEnabled: true,
      coachGoal: "10k",
    });
    const update = vi
      .spyOn(apiClient, "updateCoachSettings")
      .mockResolvedValue({
        coachEnabled: true,
        coachGoal: "marathon",
      });
    render(<CoachSettingsSection />);
    const disclosure = screen.getByRole("button", {
      name: "Objectifs sportifs",
    });
    await waitFor(() => expect(disclosure).toBeEnabled());
    fireEvent.click(disclosure);
    expect(
      screen.getByRole("radio", { name: /Objectif 10 km/ }),
    ).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: /Objectif Marathon/ }));
    expect(
      await screen.findByText("Objectif de progression mis à jour"),
    ).toBeInTheDocument();
    expect(update).toHaveBeenCalledWith({ coachGoal: "marathon" });
  });

  it("keeps goals inaccessible while the coach is disabled", async () => {
    vi.spyOn(apiClient, "getCoachSettings").mockResolvedValue({
      coachEnabled: false,
      coachGoal: "casual",
    });
    const { container } = render(<CoachSettingsSection />);
    await waitFor(() =>
      expect(
        container.querySelector('[aria-busy="false"]'),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: "Objectifs sportifs" }),
    ).toBeDisabled();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });
});
