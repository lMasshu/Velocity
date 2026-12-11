import { fireEvent, render, screen, within } from "@testing-library/react";
import { IonReactRouter } from "@ionic/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SportSelection from "./SportSelection";
import { LAST_SPORT_KEY } from "../../services/workoutSport";
import { apiClient, type ActivitySummaryDto } from "../../services/apiClient";
import type { PracticedSport } from "../../services/practicedSports";
import { fakeAuth, TEST_PLAYER, withAuth } from "../../test/authTestUtils";

// ion-toggle n'expose pas de case à cocher à jsdom : on le remplace par une case native.
vi.mock("@ionic/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ionic/react")>()),
  IonToggle: ({
    children,
    checked,
    onIonChange,
  }: {
    children: string;
    checked: boolean;
    onIonChange: (event: { detail: { checked: boolean } }) => void;
  }) => (
    <label>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) =>
          onIonChange({ detail: { checked: event.target.checked } })
        }
      />
      {children}
    </label>
  ),
}));

const navigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => navigate,
}));

function renderPage() {
  return render(
    <IonReactRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <SportSelection />
    </IonReactRouter>,
  );
}

function renderAs(
  practicedSport: PracticedSport | null,
  history: ActivitySummaryDto["activityType"][],
) {
  const summaries = vi
    .spyOn(apiClient, "getActivitySummaries")
    .mockResolvedValue(
      history.map(
        (activityType, index) =>
          ({ id: `s${index}`, activityType }) as ActivitySummaryDto,
      ),
    );
  render(
    withAuth(
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <SportSelection />
      </IonReactRouter>,
      fakeAuth({ player: { ...TEST_PLAYER, practicedSport } }),
    ),
  );
  return summaries;
}

function sportsOf(group: string): (string | null)[] {
  return within(screen.getByRole("radiogroup", { name: group }))
    .getAllByRole("radio")
    .map((radio) => radio.textContent);
}

describe("Tes favoris", () => {
  afterEach(() => vi.restoreAllMocks());

  it("affiche le sport pratiqué puis les deux sports les plus fréquents", async () => {
    const summaries = renderAs("trail", [
      "run",
      "run",
      "run",
      "bike",
      "bike",
      "walk",
    ]);
    expect(await screen.findAllByRole("radiogroup")).toHaveLength(2);
    await vi.waitFor(() =>
      expect(sportsOf("Tes favoris")).toEqual(["Trail", "Course", "Vélo"]),
    );
    // Les favoris ne sont pas répétés dans « Autres sports ».
    expect(sportsOf("Autres sports")).toEqual([
      "VTT",
      "Marche",
      "Randonnée",
      "Ski de fond",
    ]);
    const [from, to] = summaries.mock.calls[0] as [Date, Date];
    expect(to.getTime() - from.getTime()).toBe(365 * 86_400_000);
  });

  it("triathlon : vélo et course, puis le 3e sport le plus pratiqué", async () => {
    renderAs("triathlon", ["walk", "walk", "hike"]);
    await vi.waitFor(() =>
      expect(sportsOf("Tes favoris")).toEqual(["Vélo", "Course", "Marche"]),
    );
  });

  it("sans historique, seul le sport pratiqué apparaît", async () => {
    renderAs("mtb", []);
    expect(sportsOf("Tes favoris")).toEqual(["VTT"]);
    expect(sportsOf("Autres sports")).not.toContain("VTT");
    expect(sportsOf("Autres sports")).toHaveLength(6);
  });

  it("choisir un favori le sélectionne pour le lancement", async () => {
    renderAs("biathlon", []);
    const favorite = within(
      screen.getByRole("radiogroup", { name: "Tes favoris" }),
    ).getByRole("radio", { name: "Ski de fond" });
    fireEvent.click(favorite);
    expect(favorite).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Lancer l'activité" }));
    expect(navigate).toHaveBeenLastCalledWith("/enregistrer", {
      state: { autoStart: true, sport: "cross-country-ski", view: "stats" },
    });
  });

  it("sans sport pratiqué ni historique, pas de favoris", async () => {
    const summaries = renderAs(null, []);
    await vi.waitFor(() => expect(summaries).toHaveBeenCalled());
    expect(
      screen.queryByRole("radiogroup", { name: "Tes favoris" }),
    ).not.toBeInTheDocument();
    // Sans favoris, la liste complète s'appelle simplement « Sports ».
    expect(sportsOf("Sports")).toHaveLength(7);
  });
});

describe("Choix du sport avant une sortie", () => {
  beforeEach(() => {
    localStorage.clear();
    navigate.mockReset();
  });
  afterEach(() => localStorage.clear());

  it("propose les sports enregistrables, sans la natation", () => {
    renderPage();
    expect(
      screen.getByRole("heading", { name: "Quel sport ?" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual([
      "Course",
      "Trail",
      "Vélo",
      "VTT",
      "Marche",
      "Randonnée",
      "Ski de fond",
    ]);
    expect(screen.queryByText("Natation")).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Course" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("présélectionne le dernier sport, sauf la natation", () => {
    localStorage.setItem(LAST_SPORT_KEY, "hike");
    const { unmount } = renderPage();
    expect(screen.getByRole("radio", { name: "Randonnée" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    unmount();

    localStorage.setItem(LAST_SPORT_KEY, "swim");
    renderPage();
    expect(screen.getByRole("radio", { name: "Course" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("« Lancer l'activité » démarre la sortie sur la vue Statistiques", () => {
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: "Vélo" }));
    fireEvent.click(screen.getByRole("button", { name: "Lancer l'activité" }));

    expect(navigate).toHaveBeenCalledWith("/enregistrer", {
      state: { autoStart: true, sport: "bike", view: "stats" },
    });
    expect(localStorage.getItem(LAST_SPORT_KEY)).toBe("bike");
  });
});

describe("Alerte d'allure", () => {
  afterEach(() => vi.restoreAllMocks());

  it("accepte une allure dans un seul champ, sans « : » à taper", () => {
    navigate.mockClear();
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: "Course" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Activer/ }));

    fireEvent.change(screen.getByLabelText("Plus rapide (min/km)"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText("Plus lent (min/km)"), {
      target: { value: "6.30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lancer l'activité" }));

    expect(navigate).toHaveBeenCalledWith(
      "/enregistrer",
      expect.objectContaining({
        state: expect.objectContaining({
          paceAlert: expect.objectContaining({
            unit: "pace",
            label: "5:00 – 6:30 min/km",
          }),
        }),
      }),
    );
  });

  it("remet l'allure en m:ss en quittant le champ", () => {
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: "Course" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Activer/ }));
    const field = screen.getByLabelText("Plus rapide (min/km)");

    fireEvent.change(field, { target: { value: "530" } });
    fireEvent.blur(field);

    expect(field).toHaveValue("5:30");
  });

  it("refuse une allure dont les secondes sont supérieures à 59", () => {
    navigate.mockClear();
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: "Course" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Activer/ }));
    fireEvent.change(screen.getByLabelText("Plus rapide (min/km)"), {
      target: { value: "5:75" },
    });
    fireEvent.change(screen.getByLabelText("Plus lent (min/km)"), {
      target: { value: "6" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lancer l'activité" }));

    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("min/km");
  });
});
