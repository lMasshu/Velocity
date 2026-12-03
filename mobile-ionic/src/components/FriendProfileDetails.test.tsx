import { render, screen, within } from "@testing-library/react";
import { IonReactRouter } from "@ionic/react-router";
import { describe, expect, it, vi } from "vitest";
import type { FriendProfileDto } from "../services/apiClient";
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
    });
    expect(screen.getByRole("heading", { name: "Léa" })).toBeInTheDocument();
    expect(screen.getByText("Sport pratiqué : Trail")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Niveau 4" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Compte privé").length).toBeGreaterThan(0);
    expect(screen.queryByText("Abonnés")).not.toBeInTheDocument();
    expect(screen.queryByText("Abonnements")).not.toBeInTheDocument();
    expect(screen.queryByText("Activité récente")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Seuls ses amis voient ses statistiques/),
    ).toBeInTheDocument();
    // On peut toujours s'abonner à un compte privé.
    expect(screen.getByText("Suivre")).toBeInTheDocument();
  });

  it("affiche le sport pratiqué du joueur, s’il l’a renseigné", () => {
    const { unmount } = renderProfile({
      ...profile,
      player: { ...profile.player, practicedSport: "biathlon" },
    });
    expect(screen.getByText("Sport pratiqué : Biathlon")).toBeInTheDocument();
    unmount();
    renderProfile(profile);
    expect(screen.queryByText(/Sport pratiqué/)).not.toBeInTheDocument();
  });

  it("affiche l’ancienneté, le réseau, l’expérience et le bilan autorisé", () => {
    renderProfile(profile);
    expect(screen.getByRole("heading", { name: "Léa" })).toBeVisible();
    expect(screen.getByText("Membre depuis janvier 2026")).toBeVisible();
    expect(screen.getByText("12")).toBeVisible();
    expect(screen.getByText("7")).toBeVisible();
    const progress = screen.getByRole("progressbar", {
      name: "Progression vers le niveau 5",
    });
    expect(progress).toHaveAttribute("value", "450");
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
});
