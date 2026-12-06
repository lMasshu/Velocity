import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../../../services/apiClient";
import { captainTeam, deferred } from "../teamTestData";
import DuelProposalForm, { DUEL_SEARCH_DEBOUNCE_MS } from "./DuelProposalForm";
import { proposedDuel, RIVAL_TEAM, RIVAL_TEAM_NAME } from "./duelTestData";

function renderForm(active = true) {
  const callbacks = {
    onProposed: vi.fn(),
    onCancel: vi.fn(),
    onDuelsChanged: vi.fn(),
    onTeamChanged: vi.fn(),
  };
  const view = render(
    <DuelProposalForm
      id="proposal"
      team={captainTeam()}
      active={active}
      {...callbacks}
    />,
  );
  const setActive = (next: boolean) =>
    view.rerender(
      <DuelProposalForm
        id="proposal"
        team={captainTeam()}
        active={next}
        {...callbacks}
      />,
    );
  return { ...callbacks, setActive };
}

function searchBox() {
  return screen.getByRole("searchbox", { name: "Rechercher l’équipe adverse" });
}

function submitButton() {
  return screen.getByRole("button", { name: "Proposer le duel" });
}

/** Laisse passer le délai de frappe, pour vérifier qu'aucune recherche n'est partie. */
function waitPastDebounce() {
  return new Promise((resolve) =>
    window.setTimeout(resolve, DUEL_SEARCH_DEBOUNCE_MS + 50),
  );
}

/** Cherche « Rapides » et choisit le Club des Rapides (2 membres, vélo). */
async function chooseRival() {
  const search = vi
    .spyOn(apiClient, "searchTeams")
    .mockResolvedValue([RIVAL_TEAM]);
  fireEvent.change(searchBox(), { target: { value: "Rapides" } });
  fireEvent.click(
    await screen.findByRole("button", {
      name: `Choisir l’équipe ${RIVAL_TEAM_NAME}`,
    }),
  );
  return search;
}

describe("proposition d'un duel", () => {
  afterEach(() => vi.restoreAllMocks());

  it("cherche l'équipe adverse après une pause de frappe, dès 2 caractères", async () => {
    const search = vi
      .spyOn(apiClient, "searchTeams")
      .mockResolvedValueOnce([RIVAL_TEAM])
      .mockResolvedValueOnce([]);
    renderForm();

    fireEvent.change(searchBox(), { target: { value: "R" } });
    await waitPastDebounce();
    expect(search).not.toHaveBeenCalled();

    fireEvent.change(searchBox(), { target: { value: " Ra " } });
    expect(screen.getByRole("status")).toHaveTextContent("Recherche…");
    const found = await screen.findByRole("list", { name: "Équipes trouvées" });
    expect(found).toHaveTextContent("Club des Rapides");
    expect(found).toHaveTextContent("2 membres · Vélo cette semaine");
    expect(search).toHaveBeenCalledOnce();
    expect(search).toHaveBeenCalledWith("Ra", expect.any(AbortSignal));

    fireEvent.change(searchBox(), { target: { value: "Xyz" } });
    expect(
      await screen.findByText("Aucune équipe ne correspond à « Xyz »."),
    ).toBeInTheDocument();
  });

  it("ne cherche rien tant que l'onglet n'est pas affiché", async () => {
    const search = vi
      .spyOn(apiClient, "searchTeams")
      .mockResolvedValue([RIVAL_TEAM]);
    const { setActive } = renderForm(false);

    fireEvent.change(searchBox(), { target: { value: "Rapides" } });
    await waitPastDebounce();
    expect(search).not.toHaveBeenCalled();

    setActive(true);
    expect(
      await screen.findByRole("list", { name: "Équipes trouvées" }),
    ).toBeInTheDocument();
    expect(search).toHaveBeenCalledOnce();
  });

  it("borne les participants aux deux effectifs et propose le duel", async () => {
    const duel = proposedDuel({ sport: "bike" });
    const propose = vi.spyOn(apiClient, "proposeDuel").mockResolvedValue(duel);
    const { onProposed } = renderForm();

    const count = screen.getByRole("combobox", {
      name: "Participants par équipe",
    });
    expect(screen.getAllByRole("option")).toHaveLength(3);
    expect(count).toHaveAccessibleDescription(
      /^De 1 à 3, selon les membres de chaque équipe \(3\smembres dans la tienne\)\.$/,
    );

    await chooseRival();

    const chosen = screen.getByRole("group", { name: "Équipe adverse" });
    expect(chosen).toHaveFocus();
    expect(chosen).toHaveTextContent("Club des Rapides");
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual([
      expect.stringMatching(/^1\scontre\s1$/),
      expect.stringMatching(/^2\scontre\s2$/),
    ]);
    expect(count).toHaveAccessibleDescription(
      /^De 1 à 2, selon les membres de chaque équipe \(3\smembres dans la tienne, 2\smembres chez Club des Rapides\)\.$/,
    );

    expect(
      screen.getByRole("radiogroup", { name: "Sport du duel" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Course" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Vélo" }));
    expect(screen.getByRole("radio", { name: "Vélo" })).toBeChecked();
    fireEvent.change(count, { target: { value: "2" } });
    fireEvent.click(submitButton());

    await waitFor(() => expect(onProposed).toHaveBeenCalledWith(duel));
    expect(propose).toHaveBeenCalledWith({
      opponentTeamId: "team-2",
      sport: "bike",
      participantCount: 2,
    });
  });

  it("rappelle de choisir l'équipe adverse avant l'envoi", () => {
    const propose = vi.spyOn(apiClient, "proposeDuel");
    renderForm();

    fireEvent.click(submitButton());

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choisis d’abord l’équipe adverse.",
    );
    expect(searchBox()).toHaveFocus();
    expect(propose).not.toHaveBeenCalled();
  });

  it("revient à la recherche pour changer d'adversaire", async () => {
    renderForm();
    await chooseRival();

    fireEvent.click(
      screen.getByRole("button", { name: "Changer d’équipe adverse" }),
    );

    expect(searchBox()).toHaveFocus();
    expect(searchBox()).toHaveValue("Rapides");
    expect(
      screen.queryByRole("group", { name: "Équipe adverse" }),
    ).not.toBeInTheDocument();
  });

  it("signale l'envoi en cours sans proposer deux fois", async () => {
    const sending = deferred<ReturnType<typeof proposedDuel>>();
    const propose = vi
      .spyOn(apiClient, "proposeDuel")
      .mockReturnValue(sending.promise);
    const { onProposed } = renderForm();
    await chooseRival();

    fireEvent.click(submitButton());
    const pending = await screen.findByRole("button", { name: "Envoi…" });
    expect(pending).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(pending);
    expect(propose).toHaveBeenCalledOnce();

    const duel = proposedDuel();
    sending.resolve(duel);
    await waitFor(() => expect(onProposed).toHaveBeenCalledWith(duel));
  });

  it("relit les duels quand un duel est déjà ouvert avec cette équipe", async () => {
    vi.spyOn(apiClient, "proposeDuel").mockRejectedValue(
      new ApiError(
        "Un duel est déjà ouvert avec cette équipe.",
        409,
        "DUEL_ALREADY_OPEN",
      ),
    );
    const { onDuelsChanged, onTeamChanged } = renderForm();
    await chooseRival();

    fireEvent.click(submitButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Un duel est déjà ouvert avec cette équipe.",
    );
    expect(onDuelsChanged).toHaveBeenCalledOnce();
    expect(onTeamChanged).not.toHaveBeenCalled();
    expect(
      screen.getByRole("group", { name: "Équipe adverse" }),
    ).toBeInTheDocument();
  });

  it("fait choisir une autre équipe quand l'adversaire est introuvable", async () => {
    vi.spyOn(apiClient, "proposeDuel").mockRejectedValue(
      new ApiError("Équipe introuvable.", 404),
    );
    renderForm();
    await chooseRival();

    fireEvent.click(submitButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Équipe introuvable.",
    );
    expect(searchBox()).toHaveFocus();
    expect(
      screen.queryByRole("group", { name: "Équipe adverse" }),
    ).not.toBeInTheDocument();
  });

  it("prévient l'onglet quand je ne suis plus capitaine", async () => {
    vi.spyOn(apiClient, "proposeDuel").mockRejectedValue(
      new ApiError("Action réservée au capitaine.", 403, "NOT_CAPTAIN"),
    );
    const { onTeamChanged } = renderForm();
    await chooseRival();

    fireEvent.click(submitButton());

    await waitFor(() =>
      expect(onTeamChanged).toHaveBeenCalledWith(
        "Action réservée au capitaine.",
      ),
    );
  });

  it("relit l'équipe quand elle n'a plus assez de membres", async () => {
    vi.spyOn(apiClient, "proposeDuel").mockRejectedValue(
      new ApiError(
        "Ton équipe n’a pas assez de membres pour ce nombre de participants.",
        409,
        "NOT_ENOUGH_MEMBERS",
      ),
    );
    const { onTeamChanged } = renderForm();
    await chooseRival();

    fireEvent.click(submitButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ton équipe n’a pas assez de membres pour ce nombre de participants.",
    );
    expect(onTeamChanged).toHaveBeenCalledWith();
  });

  it("signale une recherche impossible, ou une équipe quittée entre-temps", async () => {
    vi.spyOn(apiClient, "searchTeams")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(
        new ApiError("Tu ne fais partie d’aucune équipe.", 404, "NO_TEAM"),
      );
    const { onTeamChanged } = renderForm();

    fireEvent.change(searchBox(), { target: { value: "Rapides" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Recherche impossible pour le moment.",
    );

    fireEvent.change(searchBox(), { target: { value: "Rapid" } });
    await waitFor(() =>
      expect(onTeamChanged).toHaveBeenCalledWith(
        "Tu ne fais partie d’aucune équipe.",
      ),
    );
  });

  it("se referme sur Annuler", () => {
    const { onCancel } = renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));

    expect(onCancel).toHaveBeenCalledOnce();
  });
});
