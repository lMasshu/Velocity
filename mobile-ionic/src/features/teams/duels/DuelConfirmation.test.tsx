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
  it("annonce la durée, les dates en heure locale et ce que l'adversaire verra", () => {
    renderConfirmation(waitingDuel());

    const screenRegion = screen.getByRole("region", {
      name: "Confirmer ta participation",
    });
    expect(screenRegion).toHaveFocus();
    expect(screenRegion).toHaveTextContent(
      "Ton équipe Les Foulées affronte l’équipe Club des Rapides en course.",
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
        "Quand chaque équipe comptera 2 participants confirmés.",
        "Au plus tard le mercredi 9 décembre à 06:30, sinon il sera annulé.",
      ],
      [
        "7 jours de compétition",
        "Seules tes sorties de course commencées pendant ces 7 jours comptent.",
        "Jusqu’au dimanche 13 décembre à 18:30, s’il commençait maintenant.",
      ],
      [
        "24 h de synchronisation",
        "Une sortie faite hors ligne pendant la compétition compte encore si elle est envoyée avant la fin.",
        "Jusqu’au lundi 14 décembre à 18:30.",
      ],
    ]);
    expect(screenRegion).toHaveTextContent("Dates en heure locale.");
    expect(screenRegion).toHaveTextContent(
      "Ta distance alimentera le total de ton équipe, visible par l’équipe adverse. Ni tes sorties ni leur tracé ne lui sont montrés.",
    );
    expect(screen.queryByText(/En un contre un/)).not.toBeInTheDocument();
  });

  it("prévient qu'en un contre un, le total visible est la distance du joueur", () => {
    renderConfirmation(
      waitingDuel({ participantCount: 1, myTeam: { selectedCount: 1 } }),
    );

    expect(
      screen.getByText(
        "En un contre un, ce total est ta distance : l’équipe Club des Rapides verra donc exactement la distance de tes sorties de course.",
      ),
    ).toBeInTheDocument();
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
      "Tu es le dernier participant attendu : le duel commencera dès ta confirmation.",
    );
    expect(
      screen.getByRole("region", { name: "Confirmer ta participation" }),
    ).toHaveTextContent("Jusqu’au dimanche 13 décembre à 18:30.");
    expect(screen.queryByText(/S’il commençait/)).not.toBeInTheDocument();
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
