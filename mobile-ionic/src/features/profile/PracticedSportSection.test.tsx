import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PracticedSportSection from "./PracticedSportSection";
import { apiClient } from "../../services/apiClient";
import { TEST_PLAYER } from "../../test/authTestUtils";

describe("Sport pratiqué (Paramètres)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("propose les 14 sports, dont triathlon et biathlon, et affiche le choix actuel", () => {
    render(
      <PracticedSportSection
        player={{ ...TEST_PLAYER, practicedSport: "trail" }}
      />,
    );
    const select = screen.getByLabelText("Mon sport");
    expect(select).toHaveValue("trail");
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toHaveLength(15); // « Non renseigné » + 14 sports
    expect(options).toEqual(
      expect.arrayContaining([
        "Triathlon",
        "Biathlon",
        "Ski de fond",
        "Ultra-trail",
        "Course d'orientation",
      ]),
    );
  });

  it("enregistre le nouveau sport puis recharge le compte", async () => {
    const update = vi
      .spyOn(apiClient, "updatePracticedSport")
      .mockResolvedValue({ ...TEST_PLAYER, practicedSport: "biathlon" });
    const onChanged = vi.fn();
    render(
      <PracticedSportSection player={TEST_PLAYER} onChanged={onChanged} />,
    );

    fireEvent.change(screen.getByLabelText("Mon sport"), {
      target: { value: "biathlon" },
    });
    expect(update).toHaveBeenCalledWith("biathlon");
    expect(
      await screen.findByText("Sport pratiqué enregistré."),
    ).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("revient à l'ancien choix si l'envoi échoue et propose de réessayer", async () => {
    const update = vi
      .spyOn(apiClient, "updatePracticedSport")
      .mockRejectedValueOnce(new Error("hors ligne"))
      .mockResolvedValueOnce({ ...TEST_PLAYER, practicedSport: "triathlon" });
    render(
      <PracticedSportSection
        player={{ ...TEST_PLAYER, practicedSport: "run" }}
      />,
    );

    fireEvent.change(screen.getByLabelText("Mon sport"), {
      target: { value: "triathlon" },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Sport pratiqué non enregistré",
    );
    expect(screen.getByLabelText("Mon sport")).toHaveValue("run");

    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(update).toHaveBeenLastCalledWith("triathlon"));
    expect(
      await screen.findByText("Sport pratiqué enregistré."),
    ).toBeInTheDocument();
  });

  it("permet de retirer le sport pratiqué", async () => {
    const update = vi
      .spyOn(apiClient, "updatePracticedSport")
      .mockResolvedValue({ ...TEST_PLAYER, practicedSport: null });
    render(
      <PracticedSportSection
        player={{ ...TEST_PLAYER, practicedSport: "run" }}
      />,
    );
    fireEvent.change(screen.getByLabelText("Mon sport"), {
      target: { value: "" },
    });
    expect(update).toHaveBeenCalledWith(null);
    expect(
      await screen.findByText("Sport pratiqué retiré."),
    ).toBeInTheDocument();
  });
});
