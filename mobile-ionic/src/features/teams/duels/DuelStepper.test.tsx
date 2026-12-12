import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import DuelStepper from "./DuelStepper";
import { duelSteps } from "./duelSteps";
import {
  activeDuel,
  cancelledDuel,
  closedDuel,
  declinedDuel,
  fromNow,
  preparingDuel,
  proposedDuel,
  syncingDuel,
} from "./duelTestData";

const states = (duel: Parameters<typeof duelSteps>[0]) =>
  duelSteps(duel).map((step) => step.state);

describe("duelSteps", () => {
  it("avance d'une étape à chaque statut", () => {
    expect(states(proposedDuel())).toEqual([
      "current",
      "upcoming",
      "upcoming",
      "upcoming",
    ]);
    expect(states(preparingDuel())).toEqual([
      "done",
      "current",
      "upcoming",
      "upcoming",
    ]);
    expect(states(activeDuel())).toEqual([
      "done",
      "done",
      "current",
      "upcoming",
    ]);
    expect(states(closedDuel())).toEqual(Array(4).fill("done"));
  });

  it("reste sur « En cours » pendant la synchronisation", () => {
    expect(states(syncingDuel())).toEqual([
      "done",
      "done",
      "current",
      "upcoming",
    ]);
  });

  it("s'arrête à la réponse pour un duel refusé", () => {
    const steps = duelSteps(declinedDuel());
    expect(steps[1]).toEqual({ label: "Refusé", state: "stopped" });
    expect(steps.slice(2).every((step) => step.state === "upcoming")).toBe(
      true,
    );
  });

  it("place l'annulation selon que le duel avait été accepté", () => {
    expect(duelSteps(cancelledDuel())[1]).toEqual({
      label: "Annulé",
      state: "stopped",
    });
    const accepted = cancelledDuel({ answeredAt: fromNow(-2 * 86_400_000) });
    expect(states(accepted)).toEqual(["done", "done", "stopped", "upcoming"]);
  });
});

describe("DuelStepper", () => {
  it("annonce l'étape en cours aux lecteurs d'écran", () => {
    render(<DuelStepper duel={activeDuel()} now={Date.now()} />);
    const list = screen.getByRole("list", { name: "Étapes du duel" });
    const current = list.querySelector('[aria-current="step"]');
    expect(current).toHaveTextContent("En cours, étape en cours");
  });

  it("s'arrête à l'étape où le duel a été refusé", () => {
    render(<DuelStepper duel={declinedDuel()} now={Date.now()} />);
    const steps = screen.getAllByRole("listitem");
    expect(steps).toHaveLength(2);
    expect(steps[1]).toHaveTextContent("Refusé");
  });
});
