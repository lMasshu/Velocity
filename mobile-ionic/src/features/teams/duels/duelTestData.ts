import type {
  DuelCommonDto,
  DuelDetailDto,
  DuelDto,
  DuelLineupEntryDto,
  DuelMeDto,
  DuelMyTeamDto,
  DuelOpponentDto,
  TeamPlayerDto,
  TeamSummaryDto,
} from "../../../services/teamsDto";

/*
 * Duels des tests de l'onglet Équipes (#150), vus par Alex, capitaine des Foulées
 * (`captainTeam()` de teamTestData). Fichier `.ts` sans JSX, comme teamTestData : il
 * n'importe ni `@ionic/react` ni le client de l'API. Les dates sont relatives à
 * l'instant du test : un duel « en cours » l'est toujours.
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export const MY_TEAM_ID = "team-1";
export const MY_TEAM_NAME = "Les Foulées";
export const RIVAL_TEAM_ID = "team-2";
export const RIVAL_TEAM_NAME = "Club des Rapides";

/** Équipe adverse telle que la renvoie la recherche. */
export const RIVAL_TEAM: TeamSummaryDto = {
  id: RIVAL_TEAM_ID,
  name: RIVAL_TEAM_NAME,
  avatarUrl: null,
  memberCount: 2,
  sport: "bike",
};

/** Instant décalé de `offset` millisecondes par rapport à maintenant. */
export function fromNow(offset: number): string {
  return new Date(Date.now() + offset).toISOString();
}

export function lineupEntry(
  player: TeamPlayerDto,
  confirmed = false,
): DuelLineupEntryDto {
  return { player, confirmed };
}

/** Champs communs à remplacer ; `myTeam`, `opponent` et `me` se complètent champ par champ. */
export type DuelOverrides = Partial<
  Omit<DuelCommonDto, "myTeam" | "opponent" | "me">
> & {
  myTeam?: Partial<DuelMyTeamDto>;
  opponent?: Partial<DuelOpponentDto>;
  me?: Partial<DuelMeDto>;
  lineup?: DuelLineupEntryDto[] | null;
};

type CommonFields = DuelCommonDto & { lineup: DuelLineupEntryDto[] | null };

function common(overrides: DuelOverrides): CommonFields {
  const { myTeam, opponent, me, lineup = [], ...rest } = overrides;
  return {
    id: "duel-1",
    sport: "run",
    participantCount: 2,
    createdAt: fromNow(-2 * DAY_MS),
    answeredAt: null,
    ...rest,
    myTeam: {
      id: MY_TEAM_ID,
      name: MY_TEAM_NAME,
      side: "challenger",
      selectedCount: 0,
      confirmedCount: 0,
      distanceMeters: null,
      ...myTeam,
    },
    opponent: {
      id: RIVAL_TEAM_ID,
      name: RIVAL_TEAM_NAME,
      avatarUrl: null,
      confirmedCount: 0,
      distanceMeters: null,
      ...opponent,
    },
    me: {
      role: "captain",
      selected: false,
      confirmed: false,
      contributionMeters: null,
      ...me,
    },
    lineup,
  };
}

/** Proposé par mon équipe, réponse attendue dans 40 h. */
export function proposedDuel(
  overrides: DuelOverrides & { pendingUntil?: string } = {},
): DuelDetailDto {
  const { pendingUntil = fromNow(40 * HOUR_MS), ...rest } = overrides;
  return {
    ...common(rest),
    status: "proposed",
    pendingUntil,
    startsAt: null,
    competitionEndsAt: null,
    syncEndsAt: null,
    finishedAt: null,
    result: null,
  };
}

/** Accepté il y a 12 h : sélections et confirmations attendues pendant 60 h encore. */
export function preparingDuel(
  overrides: DuelOverrides & { pendingUntil?: string } = {},
): DuelDetailDto {
  const { pendingUntil = fromNow(60 * HOUR_MS), ...rest } = overrides;
  return {
    ...common({ answeredAt: fromNow(-12 * HOUR_MS), ...rest }),
    status: "preparing",
    pendingUntil,
    startsAt: null,
    competitionEndsAt: null,
    syncEndsAt: null,
    finishedAt: null,
    result: null,
  };
}

/** Bornes exactes d'un duel parti à `startsAt` : 7 jours de compétition, puis 24 h. */
function schedule(startsAt: string) {
  const start = Date.parse(startsAt);
  return {
    startsAt,
    competitionEndsAt: new Date(start + 7 * DAY_MS).toISOString(),
    syncEndsAt: new Date(start + 8 * DAY_MS).toISOString(),
  };
}

/** Participants confirmés des deux côtés, totaux et contribution renseignés. */
function started(overrides: DuelOverrides): CommonFields {
  return common({
    answeredAt: fromNow(-3 * DAY_MS),
    ...overrides,
    myTeam: {
      selectedCount: 2,
      confirmedCount: 2,
      distanceMeters: 23_750,
      ...overrides.myTeam,
    },
    opponent: {
      confirmedCount: 2,
      distanceMeters: 19_100,
      ...overrides.opponent,
    },
    me: {
      selected: true,
      confirmed: true,
      contributionMeters: 12_000,
      ...overrides.me,
    },
  });
}

/** Compétition commencée il y a 2 jours : 5 jours restants. */
export function activeDuel(
  overrides: DuelOverrides & { startsAt?: string } = {},
): DuelDetailDto {
  const { startsAt = fromNow(-2 * DAY_MS), ...rest } = overrides;
  return {
    ...started(rest),
    status: "active",
    pendingUntil: null,
    ...schedule(startsAt),
    finishedAt: null,
    result: null,
  };
}

/** Compétition finie il y a 12 h : synchronisation jusque dans 12 h. */
export function syncingDuel(
  overrides: DuelOverrides & { startsAt?: string } = {},
): DuelDetailDto {
  const { startsAt = fromNow(-7.5 * DAY_MS), ...rest } = overrides;
  return {
    ...started(rest),
    status: "syncing",
    pendingUntil: null,
    ...schedule(startsAt),
    finishedAt: null,
    result: null,
  };
}

/** Clos il y a 2 jours, gagné par mon équipe sauf `winnerTeamId` contraire. */
export function closedDuel(
  overrides: DuelOverrides & {
    startsAt?: string;
    winnerTeamId?: string | null;
  } = {},
): DuelDetailDto {
  const {
    startsAt = fromNow(-10 * DAY_MS),
    winnerTeamId = MY_TEAM_ID,
    ...rest
  } = overrides;
  const bounds = schedule(startsAt);
  return {
    ...started(rest),
    status: "closed",
    pendingUntil: null,
    ...bounds,
    finishedAt: new Date(Date.parse(bounds.syncEndsAt) + 90_000).toISOString(),
    result:
      winnerTeamId === null
        ? {
            winnerTeamId: null,
            draw: true,
            points: { myTeam: 50, opponent: 50 },
          }
        : {
            winnerTeamId,
            draw: false,
            points:
              winnerTeamId === MY_TEAM_ID
                ? { myTeam: 102, opponent: 53 }
                : { myTeam: 53, opponent: 102 },
          },
  };
}

/** Refusé par l'équipe défiée il y a un jour. */
export function declinedDuel(
  overrides: DuelOverrides & { finishedAt?: string } = {},
): DuelDetailDto {
  const { finishedAt = fromNow(-DAY_MS), ...rest } = overrides;
  return {
    ...common({ answeredAt: finishedAt, ...rest }),
    status: "declined",
    pendingUntil: null,
    startsAt: null,
    competitionEndsAt: null,
    syncEndsAt: null,
    finishedAt,
    result: null,
  };
}

/** Annulé avant son départ il y a un jour. */
export function cancelledDuel(
  overrides: DuelOverrides & { finishedAt?: string } = {},
): DuelDetailDto {
  const { finishedAt = fromNow(-DAY_MS), ...rest } = overrides;
  return {
    ...common(rest),
    status: "cancelled",
    pendingUntil: null,
    startsAt: null,
    competitionEndsAt: null,
    syncEndsAt: null,
    finishedAt,
    result: null,
  };
}

/** Duel tel que le liste `GET /api/duels` : sans la sélection. */
export function listed(duel: DuelDetailDto): DuelDto {
  const copy: DuelDto & { lineup?: unknown } = { ...duel };
  delete copy.lineup;
  return copy;
}
