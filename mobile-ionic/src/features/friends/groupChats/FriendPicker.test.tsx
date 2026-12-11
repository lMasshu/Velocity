import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { TeamPlayerDto } from "../../../services/teamsDto";
import FriendPicker from "./FriendPicker";
import {
  ELOISE,
  HUGO,
  LEA,
  mutualFriend,
  numberedFriends,
} from "./groupChatTestData";

const FRIENDS = [ELOISE, HUGO, LEA].map(mutualFriend);

/** Sélection tenue par le parent, comme dans la page de création. */
function Picker({
  friends = FRIENDS,
  max = 24,
  initial = [],
  memberIds,
  onToggle = () => undefined,
}: {
  friends?: TeamPlayerDto[];
  max?: number;
  initial?: string[];
  memberIds?: ReadonlySet<string>;
  onToggle?: (playerId: string, checked: boolean) => void;
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(initial),
  );
  return (
    <>
      <h2 id="titre">Amis du groupe</h2>
      <p id="regle">Choisis de 2 à 24 amis.</p>
      <FriendPicker
        friends={friends}
        selected={selected}
        max={max}
        labelledBy="titre"
        describedBy="regle"
        memberIds={memberIds}
        onToggle={(playerId, checked) => {
          onToggle(playerId, checked);
          setSelected((previous) => {
            const next = new Set(previous);
            if (checked) next.add(playerId);
            else next.delete(playerId);
            return next;
          });
        }}
      />
    </>
  );
}

describe("choix des amis d'un groupe", () => {
  it("présente une case par ami dans une liste nommée par son titre", () => {
    render(<Picker />);

    const list = screen.getByRole("group", { name: "Amis du groupe" });
    expect(list).toHaveAccessibleDescription("Choisis de 2 à 24 amis.");
    expect(within(list).getAllByRole("checkbox")).toHaveLength(3);
    expect(
      within(list).getByRole("checkbox", { name: "Éloïse" }),
    ).not.toBeChecked();
  });

  it("coche et décoche un ami en touchant sa ligne", async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    render(<Picker onToggle={onToggle} />);

    await user.click(screen.getByText("Hugo"));
    expect(screen.getByRole("checkbox", { name: "Hugo" })).toBeChecked();
    expect(onToggle).toHaveBeenLastCalledWith(HUGO.id, true);

    await user.click(screen.getByRole("checkbox", { name: "Hugo" }));
    expect(screen.getByRole("checkbox", { name: "Hugo" })).not.toBeChecked();
    expect(onToggle).toHaveBeenLastCalledWith(HUGO.id, false);
  });

  it("cherche un pseudo sans tenir compte des accents ni de la casse", async () => {
    const user = userEvent.setup();
    render(<Picker />);

    await user.type(
      screen.getByRole("searchbox", { name: "Rechercher un ami" }),
      "ELO",
    );

    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(
      screen.getByRole("checkbox", { name: "Éloïse" }),
    ).toBeInTheDocument();
  });

  it("annonce une recherche sans résultat et garde la sélection masquée", async () => {
    const user = userEvent.setup();
    render(<Picker initial={[LEA.id]} />);
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();

    await user.type(
      screen.getByRole("searchbox", { name: "Rechercher un ami" }),
      "zz",
    );

    expect(status).toHaveTextContent("Aucun ami ne correspond à « zz ».");
    expect(screen.queryByRole("checkbox")).toBeNull();

    await user.clear(
      screen.getByRole("searchbox", { name: "Rechercher un ami" }),
    );
    expect(screen.getByRole("checkbox", { name: "Lea" })).toBeChecked();
    expect(status).toBeEmptyDOMElement();
  });

  it("désactive les autres cases une fois le maximum atteint", async () => {
    const user = userEvent.setup();
    const friends = numberedFriends(3);
    render(<Picker friends={friends} max={2} initial={[friends[0].id]} />);

    await user.click(screen.getByRole("checkbox", { name: "Ami 02" }));

    expect(screen.getByRole("checkbox", { name: "Ami 03" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Ami 01" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "Ami 02" })).toHaveFocus();

    await user.click(screen.getByRole("checkbox", { name: "Ami 01" }));
    expect(screen.getByRole("checkbox", { name: "Ami 03" })).toBeEnabled();
  });

  it("présente les membres actuels cochés et désactivés", () => {
    render(<Picker memberIds={new Set([LEA.id])} />);

    const member = screen.getByRole("checkbox", { name: "Lea Déjà membre" });
    expect(member).toBeChecked();
    expect(member).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Hugo" })).toBeEnabled();
  });
});
