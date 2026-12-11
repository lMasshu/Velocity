import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import PrivacyRadiusControl, {
  type PrivacyRadiusControlProps,
} from "./PrivacyRadiusControl";
import type { TrackMaskMeters } from "../../services/trackPrivacy";

const LEGEND = "Masquer le départ et l'arrivée";
const HELP =
  "Tes abonnés ne voient pas le tracé autour de ton départ et de ton arrivée, même quand tu y repasses. La zone cachée est décalée pour que son centre ne désigne pas ton départ : elle couvre environ cette distance, entre la moitié et une fois et demie selon la direction. Tes totaux restent complets.";
const WARNING =
  "Sans masquage, tes abonnés voient aussi ton départ et ton arrivée, souvent ton domicile.";
const SMALL_WARNING =
  "À 50 m, la zone cachée est petite : ton départ se devine à quelques dizaines de mètres près.";
const LIBRARY =
  "Les parcours que tes sorties ajoutent à la bibliothèque, et ceux que tu y publies, cachent cette distance, 200 m au moins.";
const CROSSING_WARNING =
  "Tes parcours de la bibliothèque cachent 200 m, une autre zone que celle de tes abonnés : un abonné qui en reconnaît un pourrait croiser les deux zones et situer plus précisément ton départ. À 200 m ou plus, c’est la même zone.";
const LIBRARY_HIDDEN_MAP =
  "Les parcours que tes sorties ajoutent à la bibliothèque, et ceux que tu y publies, cachent cette distance autour de ton départ et de ton arrivée, 200 m au moins.";
const LABELS = ["Aucun", "50 m", "100 m", "200 m", "500 m", "1 km"];

function renderControl(props: Partial<PrivacyRadiusControlProps> = {}) {
  const onSelect = vi.fn();
  const view = render(
    <PrivacyRadiusControl value={200} onSelect={onSelect} {...props} />,
  );
  return { onSelect, ...view };
}

/** Réglage tenu par un état local, comme dans la section : la valeur suit le choix. */
function StatefulControl({
  onSelect,
}: {
  onSelect: (value: TrackMaskMeters) => void;
}) {
  const [value, setValue] = useState<number>(200);
  return (
    <PrivacyRadiusControl
      value={value}
      onSelect={(next) => {
        onSelect(next);
        setValue(next);
      }}
    />
  );
}

const group = () => screen.getByRole("group", { name: LEGEND });

describe("PrivacyRadiusControl", () => {
  it("décrit le masquage sous un groupe légendé", () => {
    renderControl();

    expect(group()).toHaveAccessibleDescription(`${HELP} ${LIBRARY}`);
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    expect(screen.queryByText(SMALL_WARNING)).not.toBeInTheDocument();
  });

  it("propose six boutons radio natifs d'un même groupe, la valeur cochée", () => {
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

  it("transmet la distance choisie, mais pas un nouveau clic sur l'option cochée", async () => {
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

  it("avertit que le départ et l'arrivée sont visibles sans masquage", () => {
    renderControl({ value: 0 });

    expect(screen.getByText(WARNING)).toBeInTheDocument();
    expect(group()).toHaveAccessibleDescription(
      `${HELP} ${LIBRARY} ${WARNING}`,
    );
  });

  it("carte cachée, ne parle que de la bibliothèque, sans avertissement (#213)", () => {
    for (const value of [0, 50, 500]) {
      const { unmount } = renderControl({ value, mapShown: false });
      expect(group()).toHaveAccessibleDescription(LIBRARY_HIDDEN_MAP);
      expect(screen.queryByText(HELP)).not.toBeInTheDocument();
      unmount();
    }
  });
});

describe("PrivacyRadiusControl à 50 m (#210)", () => {
  it("avertit qu'une petite zone cachée protège peu le départ", () => {
    renderControl({ value: 50 });

    expect(screen.getByText(SMALL_WARNING)).toBeInTheDocument();
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    expect(group()).toHaveAccessibleDescription(
      `${HELP} ${LIBRARY} ${SMALL_WARNING} ${CROSSING_WARNING}`,
    );
  });
});

describe("PrivacyRadiusControl et la bibliothèque (#213)", () => {
  it("avertit qu'à 50 ou 100 m, la bibliothèque tire une autre zone que les abonnés", () => {
    renderControl({ value: 100 });
    expect(group()).toHaveAccessibleDescription(
      `${HELP} ${LIBRARY} ${CROSSING_WARNING}`,
    );
  });

  it("ne le signale pas à partir de 200 m, ni carte cachée", () => {
    for (const props of [
      { value: 200 },
      { value: 500 },
      { value: 100, mapShown: false },
    ]) {
      const { unmount } = renderControl(props);
      expect(screen.queryByText(CROSSING_WARNING)).not.toBeInTheDocument();
      unmount();
    }
  });
});
