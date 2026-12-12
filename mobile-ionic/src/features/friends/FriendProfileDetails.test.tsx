import { render, screen, within } from "@testing-library/react";
import { IonReactRouter } from "@ionic/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, type FriendProfileDto } from "../../services/apiClient";
import FriendProfileDetails from "./FriendProfileDetails";

const profile: FriendProfileDto = {
  player: {
    id: "lea",
    username: "Léa",
    level: 4,
    experience: 3450,
    createdAt: "2026-01-15T10:00:00.000Z",
  },
  following: true,
  followsMe: true,
  followerCount: 12,
  followingCount: 7,
  activitySummary: {
    activityCount: 2,
    distanceMeters: 7450,
    durationSeconds: 3600,
  },
};

/** Ligne « Sport pratiqué » des infos du compte, comme sur « Profil ». */
function sportBadge(label: string): HTMLElement | null {
  return screen
    .getByText(`Sport pratiqué : ${label}`)
    .closest(".sq-profile-meta-row");
}

function renderProfile(value: FriendProfileDto) {
  return render(
    <IonReactRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <FriendProfileDetails
        profile={value}
        conversationPath="/amis/lea/messages"
        pending={false}
        onFollow={vi.fn()}
      />
    </IonReactRouter>,
  );
}

describe("profil détaillé d’un joueur", () => {
  let achievements: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    achievements = vi
      .spyOn(apiClient, "getFriendAchievements")
      .mockResolvedValue({
        trophies: [],
        collectionSize: 42,
        exploits: {
          longestDistance: null,
          biggestClimb: null,
          bestWeeklyStreak: 0,
          questsCompleted: 0,
        },
      });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("compte privé hors amis : l’en-tête et le niveau, sans abonnés ni activité", () => {
    renderProfile({
      player: {
        ...profile.player,
        practicedSport: "trail",
        accountVisibility: "private",
      },
      following: false,
      followsMe: false,
      restricted: true,
      teamName: "Ennemis",
    });
    expect(screen.getByRole("heading", { name: "Léa" })).toBeInTheDocument();
    expect(sportBadge("Trail")).toHaveTextContent("Sport pratiqué : Trail");
    expect(
      screen.getByRole("heading", { name: "Points de progression" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Niveau").previousSibling).toHaveTextContent("4");
    expect(screen.getAllByText("Compte privé").length).toBeGreaterThan(0);
    expect(screen.queryByText("Abonnés")).not.toBeInTheDocument();
    expect(screen.queryByText("Équipe : Ennemis")).not.toBeInTheDocument();
    expect(screen.queryByText("Abonnements")).not.toBeInTheDocument();
    expect(screen.queryByText("Activité récente")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Seuls ses amis voient ses statistiques/),
    ).toBeInTheDocument();
    // On peut toujours s'abonner à un compte privé.
    expect(screen.getByText("Suivre")).toBeInTheDocument();
    expect(screen.queryByText("Trophées et exploits")).toBeNull();
    expect(achievements).not.toHaveBeenCalled();
    // La jauge reste visible sur un compte privé : en points de progression, plus en XP.
    expect(screen.getByText("450 / 1 000 pts")).toBeVisible();
    expect(screen.queryByText(/\bXP\b/)).toBeNull();
  });

  it("affiche la bannière équipée avec le profil complet, jamais sur un en-tête restreint", () => {
    const banner = {
      id: "banner-france",
      name: "Bannière France",
      imageUrl: null,
    };
    const { container, unmount } = renderProfile({ ...profile, banner });
    expect(
      container.querySelector(".friend-profile-hero.has-banner .is-france"),
    ).not.toBeNull();
    unmount();

    const restricted = renderProfile({
      player: { ...profile.player, accountVisibility: "private" },
      following: false,
      followsMe: false,
      restricted: true,
      banner,
    });
    expect(restricted.container.querySelector(".sq-profile-banner")).toBeNull();
  });

  it("affiche le sport pratiqué du joueur, s’il l’a renseigné", () => {
    const { unmount } = renderProfile({
      ...profile,
      teamName: "Ennemis",
      player: { ...profile.player, practicedSport: "biathlon" },
    });
    expect(screen.getByText("Équipe : Ennemis")).toBeVisible();
    expect(sportBadge("Biathlon")).toHaveTextContent(
      "Sport pratiqué : Biathlon",
    );
    unmount();
    renderProfile(profile);
    expect(screen.queryByText(/Sport pratiqué/)).not.toBeInTheDocument();
  });

  it("affiche l’ancienneté, le réseau, les points de progression et le bilan autorisé", () => {
    renderProfile(profile);
    expect(screen.getByRole("heading", { name: "Léa" })).toBeVisible();
    expect(screen.getByText("Membre depuis janvier 2026")).toBeVisible();
    expect(screen.getByText("12")).toBeVisible();
    expect(screen.getByText("7")).toBeVisible();
    const progress = screen.getByRole("progressbar", {
      name: "Progression vers le niveau 5",
    });
    expect(progress).toHaveAttribute("aria-valuenow", "450");
    expect(progress).toHaveAttribute("aria-valuemax", "1000");
    // Forme courte à l'écran, masquée aux lecteurs d'écran, qui lisent la forme longue.
    const shown = (text: string) => {
      const element = screen.getByText(text);
      expect(element).toBeVisible();
      expect(element).toHaveAttribute("aria-hidden", "true");
    };
    const spoken = (text: string) =>
      expect(screen.getByText(text)).toHaveClass("sq-visually-hidden");
    shown("450 / 1 000 pts");
    spoken("450 points de progression sur 1 000");
    shown("3 450 pts au total");
    spoken("3 450 points de progression au total");
    shown("550 pts avant le niveau 5");
    spoken("550 points de progression avant le niveau 5");
    expect(screen.queryByText(/\bXP\b/)).toBeNull();
    const activity = screen.getByRole("region", { name: "Activité récente" });
    expect(within(activity).getByText("7,5 km")).toBeVisible();
    expect(within(activity).getByText("2")).toBeVisible();
    expect(screen.getByText("Discuter")).toBeVisible();
  });

  it("réserve l’activité au suivi et distingue un bilan vide", () => {
    const page = renderProfile({
      ...profile,
      following: false,
      activitySummary: null,
    });
    expect(
      screen.getByText("Suis ce joueur pour voir le bilan de ses sorties."),
    ).toBeVisible();
    expect(screen.queryByText("Discuter")).toBeNull();
    page.unmount();
    renderProfile({
      ...profile,
      activitySummary: {
        activityCount: 0,
        distanceMeters: 0,
        durationSeconds: 0,
      },
    });
    expect(
      screen.getByText("Aucune sortie enregistrée sur cette période."),
    ).toBeVisible();
  });

  it("affiche le lien avec le joueur connecté", () => {
    const page = renderProfile(profile);
    expect(screen.getByText("Vous vous suivez")).toBeVisible();
    expect(screen.queryByText("Te suit")).toBeNull();
    page.unmount();

    const followsMe = renderProfile({ ...profile, following: false });
    expect(screen.getByText("Te suit")).toBeVisible();
    expect(screen.queryByText("Vous vous suivez")).toBeNull();
    followsMe.unmount();

    renderProfile({ ...profile, followsMe: false });
    expect(screen.queryByText("Te suit")).toBeNull();
    expect(screen.queryByText("Vous vous suivez")).toBeNull();
    expect(screen.queryByText("Compte privé")).toBeNull();
  });

  it("met en avant Discuter entre amis et Suivre sinon", () => {
    const page = renderProfile(profile);
    const actions = screen.getAllByText(/^(Discuter|Ne plus suivre)$/);
    expect(actions.map((action) => action.textContent)).toEqual([
      "Discuter",
      "Ne plus suivre",
    ]);
    // Mêmes boutons que « Profil » : l'action principale en vert, l'autre neutre.
    expect(screen.getByRole("link", { name: "Discuter" })).toHaveClass(
      "is-primary",
    );
    expect(
      screen.getByRole("button", { name: "Ne plus suivre" }),
    ).not.toHaveClass("is-primary");
    page.unmount();

    // Il me suit déjà : l'action devient « Suivre en retour ».
    renderProfile({ ...profile, following: false });
    expect(
      screen.getByRole("button", { name: "Suivre en retour" }),
    ).toHaveClass("is-primary");
    expect(
      screen.getByText("Il faut vous suivre mutuellement pour discuter."),
    ).toBeVisible();
  });

  it("annonce le chargement de l’activité juste après un abonnement", () => {
    renderProfile({ ...profile, activitySummary: null });
    expect(screen.getByText("Chargement de l’activité…")).toHaveAttribute(
      "role",
      "status",
    );
    expect(screen.queryByText("Sorties")).toBeNull();
  });

  it("affiche la vitrine des trophées aux abonnés, une invitation aux autres", async () => {
    const page = renderProfile(profile);
    const empty = await screen.findByText(/Pas encore de trophée ni d’exploit/);
    expect(empty).toBeVisible();
    expect(empty).toHaveTextContent(
      "ses premières sorties et ses premiers défis du jour les débloqueront.",
    );
    expect(achievements).toHaveBeenCalledWith("lea", expect.any(AbortSignal));
    page.unmount();

    achievements.mockClear();
    renderProfile({ ...profile, following: false, activitySummary: null });
    expect(
      screen.getByText(
        "Suis ce joueur pour voir ses trophées et ses exploits.",
      ),
    ).toBeVisible();
    expect(achievements).not.toHaveBeenCalled();
  });
});
