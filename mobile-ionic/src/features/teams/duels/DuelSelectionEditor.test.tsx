import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DuelDetailDto } from "../../../services/teamsDto";
import { ALEX, captainTeam, LEA, SAM } from "../teamTestData";
import DuelSelectionEditor from "./DuelSelectionEditor";
import { lineupEntry, preparingDuel } from "./duelTestData";

/** Alex (capitaine, a confirmé) et Léa sélectionnés pour un 2 contre 2 ; Noé reste libre. */
function fullSelection(): DuelDetailDto {
  return preparingDuel({
    myTeam: { selectedCount: 2, confirmedCount: 1 },
    lineup: [lineupEntry(ALEX, true), lineupEntry(LEA)],
  });
}

function renderEditor(duel: DuelDetailDto, pending = false) {
  const callbacks = { onSave: vi.fn(), onCancel: vi.fn() };
  render(
    <DuelSelectionEditor
      id="selection"
      duel={duel}
      team={captainTeam()}
      pending={pending}
      {...callbacks}
    />,
  );
  return callbacks;
}

function player(name: RegExp) {
  return screen.getByRole("checkbox", { name });
}

function selectionHint() {
  return screen.getByText(/^Sélection :/);
}

describe("sélection des participants d'un duel", () => {
  it("part de la sélection actuelle et borne le nombre de participants", () => {
    const { onSave } = renderEditor(fullSelection());

    const group = screen.getByRole("group", {
      name: "Participants de ton équipe",
    });
    expect(group).toHaveAttribute("aria-describedby", selectionHint().id);
    expect(selectionHint()).toHaveTextContent(
      "Sélection : 2 joueurs sur 2. Retire un joueur pour en choisir un autre.",
    );
    expect(player(/^Alex \(toi\) Capitaine · a confirmé$/)).toBeChecked();
    expect(player(/^Léa Membre$/)).toBeChecked();
    expect(player(/^Noé Membre$/)).not.toBeChecked();
    expect(player(/^Noé/)).toBeDisabled();

    const save = screen.getByRole("button", {
      name: "Enregistrer la sélection",
    });
    expect(save).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("remplace un joueur et envoie la sélection complète, capitaine en tête", () => {
    const { onSave } = renderEditor(fullSelection());

    fireEvent.click(player(/^Léa/));
    expect(selectionHint()).toHaveTextContent("Sélection : 1 joueur sur 2.");
    expect(player(/^Noé/)).toBeEnabled();

    fireEvent.click(player(/^Noé/));
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer la sélection" }),
    );

    expect(onSave).toHaveBeenCalledWith(["alex", "noe"]);
  });

  it("garde un joueur sélectionné que la liste des membres n'a pas encore", () => {
    renderEditor(
      preparingDuel({
        myTeam: { selectedCount: 1, confirmedCount: 1 },
        lineup: [lineupEntry(SAM, true)],
      }),
    );

    expect(player(/^Sam Membre · a confirmé$/)).toBeChecked();
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);
  });

  it("coche toute l'équipe d'emblée quand elle tient entière dans le duel", () => {
    const { onSave } = renderEditor(preparingDuel({ participantCount: 3 }));

    expect(player(/^Alex/)).toBeChecked();
    expect(player(/^Léa/)).toBeChecked();
    expect(player(/^Noé/)).toBeChecked();
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer la sélection" }),
    );

    expect(onSave).toHaveBeenCalledWith(["alex", "lea", "noe"]);
  });

  it("ne coche personne d'emblée quand l'équipe dépasse le format du duel", () => {
    renderEditor(preparingDuel());

    for (const box of screen.getAllByRole("checkbox")) {
      expect(box).not.toBeChecked();
    }
  });

  it("ne change rien pendant l'enregistrement", () => {
    const { onSave, onCancel } = renderEditor(fullSelection(), true);

    fireEvent.click(player(/^Léa/));
    expect(player(/^Léa/)).toBeChecked();

    const saving = screen.getByRole("button", { name: "Enregistrement…" });
    expect(saving).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(saving);
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));

    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("referme sans enregistrer", () => {
    const { onSave, onCancel } = renderEditor(fullSelection());

    fireEvent.click(player(/^Léa/));
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));

    expect(onCancel).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });
});
