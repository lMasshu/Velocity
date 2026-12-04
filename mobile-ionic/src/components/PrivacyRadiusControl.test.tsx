import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import PrivacyRadiusControl, {
  type PrivacyRadiusControlProps,
} from "./PrivacyRadiusControl";
import type { PrivacyRadiusMeters } from "../services/activitySeries";

const LEGEND = "Masquer le départ et l'arrivée";
const HELP =
  "Tes abonnés voient ta sortie sans le début ni la fin du tracé dans ce rayon. Les statistiques restent complètes.";
const LABELS = ["Aucun", "100 m", "200 m", "500 m", "1 km"];

function renderControl(props: Partial<PrivacyRadiusControlProps> = {}) {
  const onSelect = vi.fn();
  const view = render(
    <PrivacyRadiusControl
      value={200}
      status="idle"
      onSelect={onSelect}
      {...props}
    />,
  );
  return { onSelect, ...view };
}

/** Réglage tenu par un état local, comme sur la page : la valeur suit le choix. */
function StatefulControl({
  onSelect,
}: {
  onSelect: (value: PrivacyRadiusMeters) => void;
}) {
  const [value, setValue] = useState<number>(200);
  return (
    <PrivacyRadiusControl
      value={value}
      status="idle"
      onSelect={(next) => {
        onSelect(next);
        setValue(next);
      }}
    />
  );
}

const group = () => screen.getByRole("group", { name: LEGEND });

describe("PrivacyRadiusControl", () => {
  it("présente le réglage dans sa propre carte, titrée « Confidentialité de la carte »", () => {
    renderControl();

    const region = screen.getByRole("region", {
      name: "Confidentialité de la carte",
    });
    expect(region).toHaveClass("sq-card", "sq-detail-section");
    expect(
      within(region).getByRole("heading", {
        level: 2,
        name: "Confidentialité de la carte",
      }),
    ).toBeInTheDocument();
    expect(group()).toHaveAccessibleDescription(HELP);
  });

  it("propose cinq boutons radio natifs d'un même groupe, la valeur cochée", () => {
    renderControl();

    const radios = within(group()).getAllByRole("radio");
    expect(radios).toHaveLength(LABELS.length);
    radios.forEach((radio, index) => {
      expect(radio).toHaveAccessibleName(LABELS[index]);
      expect(radio).toHaveAttribute("type", "radio");
      expect(radio).toHaveAttribute("name", radios[0].getAttribute("name"));
    });
    expect(screen.getByRole("radio", { checked: true })).toHaveAccessibleName(
      "200 m",
    );
  });

  it("ne coche aucune option si la valeur n'est pas proposée", () => {
    renderControl({ value: 300 });

    expect(
      screen.queryByRole("radio", { checked: true }),
    ).not.toBeInTheDocument();
  });

  it("transmet le rayon choisi, mais pas un nouveau clic sur l'option cochée", async () => {
    const user = userEvent.setup();
    const { onSelect } = renderControl();

    await user.click(screen.getByRole("radio", { name: "500 m" }));
    expect(onSelect).toHaveBeenCalledWith(500);

    onSelect.mockClear();
    await user.click(screen.getByRole("radio", { name: "200 m" }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("se parcourt aux flèches comme un groupe radio natif", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<StatefulControl onSelect={onSelect} />);

    screen.getByRole("radio", { name: "200 m" }).focus();
    await user.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}");

    expect(onSelect.mock.calls).toEqual([[500], [1000], [0]]);
    expect(screen.getByRole("radio", { name: "Aucun" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "Aucun" })).toBeChecked();
  });

  it("garde une zone de statut polie, vide au repos", () => {
    renderControl();

    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toBeEmptyDOMElement();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("annonce l'enregistrement sans désactiver les options", () => {
    renderControl({ status: "saving" });

    expect(screen.getByRole("status")).toHaveTextContent("Enregistrement…");
    expect(group()).toBeEnabled();
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toBeEnabled();
    }
  });

  it("confirme le réglage enregistré", () => {
    renderControl({ status: "saved" });

    expect(screen.getByRole("status")).toHaveTextContent("Réglage enregistré.");
  });

  it("signale un échec par une alerte", () => {
    renderControl({ status: "error" });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Le réglage n'a pas pu être enregistré. Réessaie.",
    );
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("se désactive avec sa raison, affichée sous la légende", () => {
    const reason = "Disponible une fois la sortie synchronisée.";
    renderControl({ disabledReason: reason });

    expect(group()).toBeDisabled();
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toBeDisabled();
    }
    expect(
      group().querySelector("legend")?.nextElementSibling,
    ).toHaveTextContent(reason);
    expect(group()).toHaveAccessibleDescription(`${reason} ${HELP}`);
  });
});
