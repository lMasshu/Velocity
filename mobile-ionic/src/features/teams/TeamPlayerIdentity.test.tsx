import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import TeamPlayerIdentity from "./TeamPlayerIdentity";
import { ALEX, LEA, NOE, ROUTER_FUTURE } from "./teamTestData";

function renderInRouter(children: ReactNode) {
  return render(<MemoryRouter future={ROUTER_FUTURE}>{children}</MemoryRouter>);
}

describe("identité d'un joueur dans l'onglet Équipes", () => {
  it("mène au profil du joueur, avec sa ligne d'information en description", () => {
    renderInRouter(<TeamPlayerIdentity player={LEA} meta="Capitaine" linked />);

    const link = screen.getByRole("link", { name: "Voir le profil de Léa" });
    expect(link).toHaveAttribute("href", "/amis/lea?retour=equipe");
    expect(link).toHaveAccessibleDescription("Capitaine");
  });

  it("signale un compte privé par un cadenas et en description", () => {
    renderInRouter(<TeamPlayerIdentity player={NOE} linked />);

    expect(
      screen.getByRole("link", { name: "Voir le profil de Noé" }),
    ).toHaveAccessibleDescription("Compte privé");
    expect(document.querySelector(".sq-team-lock")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("ajoute le compte privé à la ligne d'information", () => {
    renderInRouter(<TeamPlayerIdentity player={NOE} meta="Membre" linked />);

    expect(
      screen.getByRole("link", { name: "Voir le profil de Noé" }),
    ).toHaveAccessibleDescription(/^Membre\s?, compte privé$/);
  });

  it("me désigne sans lien vers mon propre profil", () => {
    renderInRouter(
      <TeamPlayerIdentity player={ALEX} isMe meta="Capitaine" linked />,
    );

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("(toi)")).toBeInTheDocument();
    expect(screen.getByText("Capitaine")).toBeInTheDocument();
  });

  it("reste un simple texte sans lien demandé", () => {
    renderInRouter(<TeamPlayerIdentity player={LEA} />);

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("Léa")).toBeInTheDocument();
  });
});
