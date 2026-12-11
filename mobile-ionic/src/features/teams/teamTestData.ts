import { createElement, type ReactNode } from "react";
import type { SearchedPlayerDto } from "../../services/apiClient";
import type {
  MyTeamDto,
  ReceivedTeamInvitationDto,
  SentTeamInvitationDto,
  TeamLeaderboardDto,
  TeamMemberDto,
  TeamPlayerDto,
  TeamRole,
} from "../../services/teamsDto";

/*
 * Données et doublures des tests de l'onglet Équipes (#150). Fichier `.ts` sans JSX : il
 * n'est pas une suite de tests et ne doit importer ni `@ionic/react` (il sert à le simuler),
 * ni le client de l'API.
 */

/** Options du routeur des tests, les mêmes que l'application (sans avertissement v7). */
export const ROUTER_FUTURE = {
  v7_startTransition: true,
  v7_relativeSplatPath: true,
} as const;

/** Instant donné en heure locale : l'affichage ne dépend pas du fuseau de la machine. */
export function localIso(
  year: number,
  monthIndex: number,
  day: number,
  hour = 0,
  minute = 0,
): string {
  return new Date(year, monthIndex, day, hour, minute).toISOString();
}

/** Instant passé de quelques minutes : « Il y a 5 min ». */
export function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

/** Promesse résolue ou rejetée à la main, pour observer un état en cours. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

export function teamPlayer(
  player: Pick<TeamPlayerDto, "id" | "username"> & Partial<TeamPlayerDto>,
): TeamPlayerDto {
  return {
    level: 4,
    experience: 1200,
    createdAt: "2026-01-10T08:00:00.000Z",
    avatarUrl: null,
    practicedSport: null,
    accountVisibility: "public",
    ...player,
  };
}

/** Le joueur connecté. */
export const ALEX = teamPlayer({ id: "alex", username: "Alex", level: 8 });
export const LEA = teamPlayer({ id: "lea", username: "Léa", level: 5 });
/** Compte privé. */
export const NOE = teamPlayer({
  id: "noe",
  username: "Noé",
  level: 3,
  accountVisibility: "private",
});
/** Joueur sans équipe, trouvé par la recherche. */
export const SAM = teamPlayer({ id: "sam", username: "Sam", level: 2 });
/** Joueur invité par mon équipe, sans réponse. */
export const MAX = teamPlayer({ id: "max", username: "Max", level: 6 });

export function teamMember(
  player: TeamPlayerDto,
  role: TeamRole = "member",
  isMe = false,
): TeamMemberDto {
  return { player, role, joinedAt: "2026-11-02T09:00:00.000Z", isMe };
}

/** Mon équipe dont je suis capitaine, membres dans l'ordre de l'API. */
export function captainTeam(overrides: Partial<MyTeamDto> = {}): MyTeamDto {
  return {
    id: "team-1",
    name: "Les Foulées",
    avatarUrl: null,
    createdAt: "2026-11-01T09:00:00.000Z",
    myRole: "captain",
    nameEditableAt: null,
    avatarEditableAt: null,
    maxMembers: 20,
    sport: { current: "run", next: null },
    members: [
      teamMember(ALEX, "captain", true),
      teamMember(LEA),
      teamMember(NOE),
    ],
    points: 0,
    rank: 1,
    hasOpenDuel: false,
    ...overrides,
  };
}

/** Mon équipe dont Léa est capitaine, listée après moi : l'écran la remet en tête. */
export function memberTeam(overrides: Partial<MyTeamDto> = {}): MyTeamDto {
  return captainTeam({
    myRole: "member",
    members: [
      teamMember(ALEX, "member", true),
      teamMember(LEA, "captain"),
      teamMember(NOE),
    ],
    ...overrides,
  });
}

/** Semaine du lundi 30 novembre au lundi 7 décembre 2026, 01:00 en heure locale. */
export const TEAM_WEEK = {
  start: localIso(2026, 10, 30, 1),
  end: localIso(2026, 11, 7, 1),
};

export function teamLeaderboard(
  overrides: Partial<TeamLeaderboardDto> = {},
): TeamLeaderboardDto {
  return {
    week: TEAM_WEEK,
    sport: "run",
    entries: [
      {
        rank: 1,
        isMe: false,
        player: LEA,
        role: "member",
        distanceMeters: 12_500,
        activityCount: 3,
      },
      {
        rank: 2,
        isMe: true,
        player: ALEX,
        role: "captain",
        distanceMeters: 8_000,
        activityCount: 1,
      },
    ],
    unranked: [{ player: NOE, role: "member" }],
    ...overrides,
  };
}

export function receivedInvitation(
  overrides: Partial<ReceivedTeamInvitationDto> = {},
): ReceivedTeamInvitationDto {
  return {
    id: "inv-1",
    createdAt: minutesAgo(5),
    team: {
      id: "team-1",
      name: "Les Foulées",
      avatarUrl: null,
      memberCount: 7,
      sport: "run",
    },
    inviter: LEA,
    ...overrides,
  };
}

export function sentInvitation(
  player: TeamPlayerDto,
  overrides: Partial<SentTeamInvitationDto> = {},
): SentTeamInvitationDto {
  return {
    id: `inv-${player.id}`,
    createdAt: minutesAgo(5),
    player,
    ...overrides,
  };
}

export function searchedPlayer(player: TeamPlayerDto): SearchedPlayerDto {
  return { ...player, following: false };
}

/* ------------------------------------------------------------------------------------------ */
/* Alertes et feuilles d'actions Ionic rendues simplement dans jsdom.                         */
/* ------------------------------------------------------------------------------------------ */

interface OverlayButton {
  text: string;
  role?: string;
  handler?: () => void;
}

interface OverlayProps {
  isOpen: boolean;
  header?: string;
  message?: string;
  buttons: OverlayButton[];
  onDidDismiss?: (event: { detail: { role?: string } }) => void;
}

/** Chaque bouton appelle son `handler`, puis ferme l'overlay avec son rôle, comme Ionic. */
function overlayButtons({ buttons, onDidDismiss }: OverlayProps): ReactNode[] {
  return buttons.map((button) =>
    createElement(
      "button",
      {
        key: button.text,
        type: "button",
        onClick: () => {
          button.handler?.();
          onDidDismiss?.({ detail: { role: button.role } });
        },
      },
      button.text,
    ),
  );
}

function MockIonAlert(props: OverlayProps) {
  if (!props.isOpen) return null;

  return createElement(
    "div",
    { role: "alertdialog", "aria-label": props.header },
    createElement("p", null, props.message),
    overlayButtons(props),
  );
}

function MockIonActionSheet(props: OverlayProps) {
  if (!props.isOpen) return null;

  return createElement(
    "div",
    { role: "menu", "aria-label": props.header },
    overlayButtons(props),
  );
}

/**
 * À fusionner dans le module simulé :
 * `vi.mock("@ionic/react", async (importOriginal) => ({ ...(await importOriginal()),
 * ...(await import("./teamTestData")).ionOverlayMocks }))`.
 */
export const ionOverlayMocks = {
  IonAlert: MockIonAlert,
  IonActionSheet: MockIonActionSheet,
};
