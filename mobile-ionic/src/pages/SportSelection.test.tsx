import { fireEvent, render, screen } from "@testing-library/react";
import { IonReactRouter } from "@ionic/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SportSelection from "./SportSelection";
import { LAST_SPORT_KEY } from "../services/workoutSport";

const navigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => navigate,
}));

function renderPage() {
  return render(
    <IonReactRouter>
      <SportSelection />
    </IonReactRouter>,
  );
}

describe("Choix du sport avant une sortie", () => {
  beforeEach(() => {
    localStorage.clear();
    navigate.mockReset();
  });
  afterEach(() => localStorage.clear());

  it("propose course, trail, vélo, marche et randonnée, sans la natation", () => {
    renderPage();
    expect(
      screen.getByRole("heading", { name: "Quel sport ?" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual([
      "Course",
      "Trail",
      "Vélo",
      "Marche",
      "Randonnée",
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
