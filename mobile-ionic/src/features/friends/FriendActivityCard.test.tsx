import fs from "node:fs";
import path from "node:path";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import FriendActivityCard from "./FriendActivityCard";
import type {
  FriendActivityDto,
  PublicPlayerDto,
} from "../../services/apiClient";

const LEA: PublicPlayerDto = {
  id: "p-lea",
  username: "Lea_Trail",
  level: 4,
  experience: 3000,
  createdAt: "2026-11-01T00:00:00.000Z",
};

// Mercredi 18 novembre 2026, 11:05 (heure locale) : la sortie a commencé il y a 2 h.
const NOW = new Date(2026, 10, 18, 11, 5);
const STARTED_AT = new Date(2026, 10, 18, 9, 5).toISOString();

function sortie(overrides: Partial<FriendActivityDto> = {}): FriendActivityDto {
  return {
    id: "a-1",
    player: LEA,
    activityType: "run",
    startedAt: STARTED_AT,
    durationSeconds: 3600,
    distanceMeters: 10_240,
    elevationGainMeters: 120,
    trace: null,
    ...overrides,
  };
}

function cardTree(activity: FriendActivityDto, now = NOW) {
  return (
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <FriendActivityCard activity={activity} now={now} />
    </MemoryRouter>
  );
}

function renderCard(activity: FriendActivityDto = sortie()) {
  return render(cardTree(activity));
}

describe("FriendActivityCard", () => {
  describe("lien vers le détail", () => {
    it("toute la carte est un lien vers la sortie de l'ami, avec un nom complet", () => {
      renderCard();

      const article = screen.getByRole("article");
      const link = within(article).getByRole("link", {
        name: "Sortie de course à pied de Lea_Trail, 10,2 km, il y a 2 h",
      });
      expect(link).toHaveAttribute("href", "/amis/p-lea/activites/a-1");
      // Le reste des mesures est lu en description, après le nom.
      expect(link).toHaveAccessibleDescription(
        /Durée\s*1 h 00.*Allure\s*5'52"\/km.*D\+\s*120 m/,
      );
    });

    it("encode les identifiants dans l'adresse du détail", () => {
      renderCard(
        sortie({ id: "sortie/1", player: { ...LEA, id: "joueur 7" } }),
      );
      expect(screen.getByRole("link")).toHaveAttribute(
        "href",
        "/amis/joueur%207/activites/sortie%2F1",
      );
    });
  });

  describe("contenu", () => {
    it("affiche l'avatar, le pseudo, la date, le sport et les mesures", () => {
      renderCard();
      const link = screen.getByRole("link");

      expect(
        within(link).getByRole("heading", { name: "Lea_Trail" }),
      ).toBeInTheDocument();
      // Initiale de l'avatar, faute de photo.
      expect(within(link).getByText("L")).toBeInTheDocument();
      const date = within(link).getByText("Aujourd'hui · 09:05");
      expect(date.tagName).toBe("TIME");
      expect(date).toHaveAttribute("dateTime", STARTED_AT);
      expect(within(link).getByText("Course à pied")).toBeInTheDocument();

      const stats = Object.fromEntries(
        within(link)
          .getAllByRole("term")
          .map((term) => [
            term.textContent ?? "",
            term.nextElementSibling?.textContent,
          ]),
      );
      expect(stats).toEqual({
        Distance: "10,2 km",
        Durée: "1 h 00",
        Allure: `5'52"/km`,
        "D+": "120 m",
      });
    });

    it("vitesse pour le vélo, allure aux 100 m sans dénivelé pour la natation", () => {
      const { unmount } = renderCard(
        sortie({
          activityType: "bike",
          distanceMeters: 60_000,
          durationSeconds: 10_800,
        }),
      );
      const bike = screen.getByRole("link");
      expect(within(bike).getByText("Vitesse")).toBeInTheDocument();
      expect(within(bike).getByText("20,0 km/h")).toBeInTheDocument();
      unmount();

      renderCard(
        sortie({
          activityType: "swim",
          distanceMeters: 1000,
          durationSeconds: 1250,
          elevationGainMeters: 0,
        }),
      );
      const swim = screen.getByRole("link", {
        name: /^Sortie de natation de Lea_Trail, 1,0 km/,
      });
      expect(within(swim).getByText(`2'05"/100 m`)).toBeInTheDocument();
      expect(within(swim).queryByText("D+")).toBeNull();
    });
  });

  it("sans carte partagée, ne dessine aucun tracé : la carte s'arrête aux mesures", () => {
    const { container } = renderCard();

    expect(
      screen.queryByRole("img", { name: /Tracé|sans tracé/ }),
    ).not.toBeInTheDocument();
    expect(container.querySelector("svg polyline")).toBeNull();
  });

  it("dessine la vignette reçue, pastilles aux bouts visibles du tracé", () => {
    const { container } = renderCard(
      sortie({
        trace: [
          [
            [2.3, 49.9],
            [2.31, 49.91],
          ],
          [
            [2.32, 49.92],
            [2.33, 49.92],
          ],
        ],
      }),
    );

    const trace = screen.getByRole("img", {
      name: "Tracé de la sortie de Lea_Trail",
    });
    expect(trace.querySelectorAll(".sq-activity-trace-line")).toHaveLength(2);
    expect(
      container.querySelectorAll(
        ".sq-activity-trace-start, .sq-activity-trace-end",
      ),
    ).toHaveLength(2);
    // Toujours dans le lien vers le détail, sans en changer le nom.
    expect(trace.closest("a")).toHaveAccessibleName(
      /^Sortie de course à pied de Lea_Trail/,
    );
  });

  describe("pseudo très long", () => {
    const styles = document.createElement("style");

    beforeAll(() => {
      styles.textContent = fs.readFileSync(
        path.resolve(__dirname, "FriendActivityCard.css"),
        "utf-8",
      );
      document.head.append(styles);
    });

    afterAll(() => styles.remove());

    it("reste entier pour les lecteurs d'écran et se tronque sur une ligne à l'écran", () => {
      const longName = "Jean-Eudes-Alexandre-De-La-Tour-D-Auvergne-Du-Chateau";
      renderCard(sortie({ player: { ...LEA, username: longName } }));

      const link = screen.getByRole("link", {
        name: `Sortie de course à pied de ${longName}, 10,2 km, il y a 2 h`,
      });
      const username = within(link).getByRole("heading", { name: longName });
      expect(getComputedStyle(username)).toMatchObject({
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      });
    });
  });
});
