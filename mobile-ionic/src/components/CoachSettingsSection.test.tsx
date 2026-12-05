import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import CoachSettingsSection from "./CoachSettingsSection";
import { apiClient, type CoachSettingsDto } from "../services/apiClient";

const NO_GOAL = { coachGoalText: null, coachRaceDate: null };

afterEach(() => vi.restoreAllMocks());
describe("Coach settings loading and disclosure", () => {
  it("keeps the same heading and a skeleton until preferences arrive", async () => {
    let finish!: (value: CoachSettingsDto) => void;
    vi.spyOn(apiClient, "getCoachSettings").mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { container } = render(<CoachSettingsSection />);
    expect(
      screen.getByRole("heading", { name: "Coach IA" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Activer le Coach IA")).toBeInTheDocument();
    expect(screen.queryByText(/Maître|Guilde/)).not.toBeInTheDocument();
    expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    finish({ coachEnabled: true, ...NO_GOAL });
    await waitFor(() =>
      expect(
        container.querySelector('[aria-busy="true"]'),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("form", { name: "Objectif sportif" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Objectifs sportifs" }));
    expect(
      screen.getByRole("form", { name: "Objectif sportif" }),
    ).toBeInTheDocument();
  });
  it("offers a retry after failing to load preferences", async () => {
    vi.spyOn(apiClient, "getCoachSettings")
      .mockRejectedValueOnce(new Error("Hors ligne"))
      .mockResolvedValue({ coachEnabled: false, ...NO_GOAL });
    render(<CoachSettingsSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    await waitFor(() =>
      expect(screen.queryByText("Hors ligne")).not.toBeInTheDocument(),
    );
  });

  const openGoal = async () => {
    const disclosure = screen.getByRole("button", {
      name: "Objectifs sportifs",
    });
    await waitFor(() => expect(disclosure).toBeEnabled());
    fireEvent.click(disclosure);
  };

  it("affiche l'objectif enregistré et enregistre un objectif libre avec sa date", async () => {
    vi.spyOn(apiClient, "getCoachSettings").mockResolvedValue({
      coachEnabled: true,
      coachGoalText: "Courir un 10 km",
      coachRaceDate: null,
    });
    const update = vi
      .spyOn(apiClient, "updateCoachSettings")
      .mockResolvedValue({
        coachEnabled: true,
        coachGoalText: "Marathon de Paris en moins de 4 h",
        coachRaceDate: "2027-04-11",
      });
    render(<CoachSettingsSection />);
    await openGoal();

    const field = screen.getByLabelText("Objectif");
    expect(field).toHaveValue("Courir un 10 km");
    const save = screen.getByRole("button", {
      name: "Enregistrer l'objectif",
    });
    expect(save).toBeDisabled();

    fireEvent.change(field, {
      target: { value: "  Marathon de Paris en moins de 4 h " },
    });
    fireEvent.change(screen.getByLabelText(/Date de la course/), {
      target: { value: "2027-04-11" },
    });
    fireEvent.click(save);

    expect(await screen.findByText("Objectif enregistré")).toBeInTheDocument();
    expect(update).toHaveBeenCalledWith({
      coachGoalText: "Marathon de Paris en moins de 4 h",
      coachRaceDate: "2027-04-11",
    });
    expect(save).toBeDisabled();
  });

  it("remplit le champ avec un exemple, sans l'enregistrer", async () => {
    vi.spyOn(apiClient, "getCoachSettings").mockResolvedValue({
      coachEnabled: true,
      ...NO_GOAL,
    });
    const update = vi.spyOn(apiClient, "updateCoachSettings");
    render(<CoachSettingsSection />);
    await openGoal();

    const shortcut = screen.getByRole("button", { name: "Courir un marathon" });
    fireEvent.click(shortcut);
    expect(screen.getByLabelText("Objectif")).toHaveValue("Courir un marathon");
    expect(shortcut).toHaveAttribute("aria-pressed", "true");
    expect(update).not.toHaveBeenCalled();
  });

  it("affiche le refus du serveur sous le formulaire", async () => {
    vi.spyOn(apiClient, "getCoachSettings").mockResolvedValue({
      coachEnabled: true,
      ...NO_GOAL,
    });
    vi.spyOn(apiClient, "updateCoachSettings").mockRejectedValue(
      new Error("Le Coach IA ne donne pas d'avis médical."),
    );
    render(<CoachSettingsSection />);
    await openGoal();

    fireEvent.change(screen.getByLabelText("Objectif"), {
      target: { value: "Courir malgré mon diabète" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer l'objectif" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "ne donne pas d'avis médical",
    );
    expect(
      screen.queryByRole("button", { name: "Réessayer" }),
    ).not.toBeInTheDocument();
  });

  it("keeps goals inaccessible while the coach is disabled", async () => {
    vi.spyOn(apiClient, "getCoachSettings").mockResolvedValue({
      coachEnabled: false,
      ...NO_GOAL,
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
    expect(
      screen.queryByRole("form", { name: "Objectif sportif" }),
    ).not.toBeInTheDocument();
  });
});
