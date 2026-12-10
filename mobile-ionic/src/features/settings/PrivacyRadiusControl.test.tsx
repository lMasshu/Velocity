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
  "Tes abonnés ne voient pas le tracé à moins de cette distance de ton départ et de ton arrivée, même quand tu y repasses. La zone cachée est décalée : son centre ne désigne pas ton départ. Tes totaux restent complets.";
const WARNING =
  "Sans masquage, tes abonnés voient aussi ton départ et ton arrivée, souvent ton domicile.";
const LABELS = ["Aucun", "100 m", "200 m", "500 m", "1 km"];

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

    expect(group()).toHaveAccessibleDescription(HELP);
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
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
    expect(group()).toHaveAccessibleDescription(`${HELP} ${WARNING}`);
  });
});
