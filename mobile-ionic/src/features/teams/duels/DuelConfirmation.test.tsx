import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DuelDetailDto } from "../../../services/teamsDto";
import { localIso } from "../teamTestData";
import DuelConfirmation from "./DuelConfirmation";
import { activeDuel, preparingDuel, type DuelOverrides } from "./duelTestData";

/** Samedi 6 décembre 2026 à 18:30, heure locale. */
const NOW = new Date(2026, 11, 6, 18, 30).getTime();

/** Sélectionné, pas encore confirmé ; départ au plus tard mercredi 9 décembre à 06:30. */
function waitingDuel(overrides: DuelOverrides = {}): DuelDetailDto {
  return preparingDuel({
    pendingUntil: localIso(2026, 11, 9, 6, 30),
    myTeam: { selectedCount: 2 },
    me: { selected: true },
    ...overrides,
  });
}

function renderConfirmation(duel: DuelDetailDto, pending = false) {
  const callbacks = { onConfirm: vi.fn(), onCancel: vi.fn() };
  render(
    <DuelConfirmation duel={duel} now={NOW} pending={pending} {...callbacks} />,
  );
  return callbacks;
}

describe("confirmation individuelle d'un duel", () => {
  it("annonce qui compte sur moi, le départ et la durée du duel", () => {
    renderConfirmation(waitingDuel());

    const screenRegion = screen.getByRole("region", {
      name: "Confirmer ta participation",
    });
    expect(screenRegion).toHaveFocus();
    expect(screenRegion).toHaveTextContent(
      "Les Foulées compte sur toi pour le duel contre Club des Rapides.",
    );
    const steps = within(
      screen.getByRole("list", { name: "Déroulé du duel" }),
    ).getAllByRole("listitem");
    expect(
      steps.map((step) =>
        Array.from(step.querySelectorAll("p"), (line) =>
          line.textContent?.replace(/\u00a0/g, " "),
        ),
      ),
    ).toEqual([
      [
        "Départ",
        "Le duel démarre dès que chaque équipe a 2 participants confirmés.",
      ],
      ["7 j de compétition", "Le duel dure 7 j à partir du départ."],
    ]);
  });

  it("annonce le départ immédiat quand ma confirmation est la dernière attendue", () => {
    renderConfirmation(
      waitingDuel({
        participantCount: 1,
        myTeam: { selectedCount: 1, confirmedCount: 0 },
        opponent: { confirmedCount: 1 },
      }),
    );

    expect(
      screen.getByRole("region", { name: "Confirmer ta participation" }),
    ).toHaveTextContent(
      "Le duel démarre dès ta confirmation : tu es le dernier attendu.",
    );
  });

  it("confirme ou revient en arrière", () => {
    const { onConfirm, onCancel } = renderConfirmation(waitingDuel());

    fireEvent.click(
      screen.getByRole("button", { name: "Je confirme ma participation" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));

    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("n'envoie rien de plus pendant la confirmation", () => {
    const { onConfirm, onCancel } = renderConfirmation(waitingDuel(), true);

    const confirm = screen.getByRole("button", { name: "Confirmation…" });
    const back = screen.getByRole("button", { name: "Annuler" });
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    expect(back).toHaveAttribute("aria-disabled", "true");

    fireEvent.click(confirm);
    fireEvent.click(back);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("ne s'affiche que pendant la préparation", () => {
    renderConfirmation(activeDuel());

    expect(
      screen.queryByRole("region", { name: "Confirmer ta participation" }),
    ).not.toBeInTheDocument();
  });
});
