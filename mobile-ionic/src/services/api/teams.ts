import type { SportType } from "../activityStats";
import {
  type MyTeamDto,
  type NewTeamDto,
  type ReceivedTeamInvitationDto,
  type SentTeamInvitationDto,
  type TeamLeaderboardDto,
  type TeamProfileDto,
  type TeamRankingDto,
  type TeamSportScheduleDto,
  type TeamSummaryDto,
  toMyTeam,
  toReceivedTeamInvitation,
  toSentTeamInvitation,
  toTeamLeaderboard,
  toTeamProfile,
  toTeamRanking,
  toTeamSportSchedule,
  toTeamSummary,
  toValidList,
} from "../teamsDto";
import { requireValid, responseField } from "./validation";
import { NotificationsApi } from "./notifications";

const INVALID_TEAM_RESPONSE = "Réponse d’équipe invalide.";
const INVALID_TEAM_INVITATIONS = "Invitations d’équipe invalides.";

/** `{ team }` d'une création ou d'une acceptation : mon équipe, forcément présente. */
async function readTeamResponse(response: Response): Promise<MyTeamDto> {
  const data: unknown = await response.json();
  return requireValid(
    toMyTeam(responseField(data, "team")),
    INVALID_TEAM_RESPONSE,
  );
}

export class TeamsApi extends NotificationsApi {
  /*
   * Équipes et duels (#150), d'après le contrat de docs/api-reference.md. Un refus est une
   * `ApiError` (statut, code, message en français) : `teamErrorMessage` (teamErrors.ts) le
   * rend affichable, `429` compris. Les requêtes sans corps n'envoient pas de Content-Type.
   */
  /** Mon équipe, ou `null` si je n'en ai pas. */
  async getMyTeam(signal?: AbortSignal): Promise<MyTeamDto | null> {
    const response = await this.authorizedFetch("/api/teams/me", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    const team = responseField(data, "team");
    return team === null
      ? null
      : requireValid(toMyTeam(team), INVALID_TEAM_RESPONSE);
  }

  /** Profil public d'une équipe, sans données individuelles de ses membres. */
  async getTeamProfile(
    teamId: string,
    signal?: AbortSignal,
  ): Promise<TeamProfileDto> {
    const response = await this.authorizedFetch(
      `/api/teams/${encodeURIComponent(teamId)}`,
      { method: "GET", signal },
    );
    const data: unknown = await response.json();
    return requireValid(
      toTeamProfile(responseField(data, "team")),
      "Profil d’équipe invalide.",
    );
  }

  /** Télécharge les octets d'une photo d'équipe avec le jeton Bearer. */
  async fetchTeamAvatar(
    teamId: string,
    avatarUrl: string,
    signal?: AbortSignal,
  ): Promise<Blob> {
    const prefix = `/api/teams/${encodeURIComponent(teamId)}/avatar?v=`;
    const version = avatarUrl.startsWith(prefix)
      ? avatarUrl.slice(prefix.length)
      : "";
    if (!/^\d+$/.test(version)) {
      throw new Error("URL de photo d’équipe invalide.");
    }
    const response = await this.authorizedFetch(`${prefix}${version}`, {
      method: "GET",
      signal,
    });
    return response.blob();
  }

  /** Capitaine : modifie le nom de mon équipe ; l'API renvoie ses dates d'éligibilité. */
  async renameMyTeam(name: string): Promise<MyTeamDto> {
    const response = await this.authorizedFetch("/api/teams/me/name", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    return readTeamResponse(response);
  }

  /** Capitaine : remplace la photo de mon équipe à partir d'une data URL préparée. */
  async uploadTeamAvatar(dataUrl: string): Promise<MyTeamDto> {
    const response = await this.authorizedFetch("/api/teams/me/avatar", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: dataUrl }),
    });
    return readTeamResponse(response);
  }

  /** Capitaine : retire la photo d'équipe (retour à l'avatar à initiales). */
  async deleteTeamAvatar(): Promise<MyTeamDto> {
    const response = await this.authorizedFetch("/api/teams/me/avatar", {
      method: "DELETE",
    });
    return readTeamResponse(response);
  }

  /** Crée une équipe dont je deviens capitaine ; son sport compte dès cette semaine. */
  async createTeam(team: NewTeamDto): Promise<MyTeamDto> {
    const response = await this.authorizedFetch("/api/teams", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: team.name, sport: team.sport }),
    });
    return readTeamResponse(response);
  }

  /** Classement hebdomadaire de mon équipe : semaine UTC, sport de la semaine. */
  async getTeamLeaderboard(signal?: AbortSignal): Promise<TeamLeaderboardDto> {
    const response = await this.authorizedFetch("/api/teams/me/leaderboard", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toTeamLeaderboard(data),
      "Classement hebdomadaire invalide.",
    );
  }

  /** Classement général des équipes par points d'équipe (#199), 50 lignes au plus. */
  async getTeamRanking(signal?: AbortSignal): Promise<TeamRankingDto> {
    const response = await this.authorizedFetch("/api/teams/leaderboard", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toTeamRanking(data),
      "Classement des équipes invalide.",
    );
  }

  /** Capitaine : programme le sport de l'équipe à partir du lundi suivant (UTC). */
  async scheduleTeamSport(sport: SportType): Promise<TeamSportScheduleDto> {
    const response = await this.authorizedFetch("/api/teams/me/sport", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sport }),
    });
    const data: unknown = await response.json();
    return requireValid(
      toTeamSportSchedule(responseField(data, "sport")),
      "Sport de l’équipe invalide.",
    );
  }

  /** Capitaine : invitations en attente de mon équipe, la plus récente en premier. */
  async getSentTeamInvitations(
    signal?: AbortSignal,
  ): Promise<SentTeamInvitationDto[]> {
    const response = await this.authorizedFetch("/api/teams/me/invitations", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toValidList(responseField(data, "invitations"), toSentTeamInvitation),
      INVALID_TEAM_INVITATIONS,
    );
  }

  /** Capitaine : invite un joueur dans mon équipe. */
  async inviteToTeam(playerId: string): Promise<SentTeamInvitationDto> {
    const response = await this.authorizedFetch("/api/teams/me/invitations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playerId }),
    });
    const data: unknown = await response.json();
    return requireValid(
      toSentTeamInvitation(responseField(data, "invitation")),
      "Invitation d’équipe invalide.",
    );
  }

  /** Capitaine : annule une invitation en attente de mon équipe. */
  async cancelTeamInvitation(invitationId: string): Promise<void> {
    await this.authorizedFetch(
      `/api/teams/me/invitations/${encodeURIComponent(invitationId)}`,
      { method: "DELETE" },
    );
  }

  /** Invitations reçues en attente : elles font foi, que la notification soit arrivée ou non. */
  async getReceivedTeamInvitations(
    signal?: AbortSignal,
  ): Promise<ReceivedTeamInvitationDto[]> {
    const response = await this.authorizedFetch("/api/teams/invitations", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toValidList(responseField(data, "invitations"), toReceivedTeamInvitation),
      INVALID_TEAM_INVITATIONS,
    );
  }

  /** Rejoint l'équipe qui m'invite ; mes autres invitations en attente sont annulées. */
  async acceptTeamInvitation(invitationId: string): Promise<MyTeamDto> {
    const response = await this.authorizedFetch(
      `/api/teams/invitations/${encodeURIComponent(invitationId)}/accept`,
      { method: "POST" },
    );
    return readTeamResponse(response);
  }

  /** Refuse une invitation reçue. */
  async declineTeamInvitation(invitationId: string): Promise<void> {
    await this.authorizedFetch(
      `/api/teams/invitations/${encodeURIComponent(invitationId)}/decline`,
      { method: "POST" },
    );
  }

  /** Capitaine : transmet mon rôle à un membre, et je deviens membre. */
  async transferTeamCaptaincy(playerId: string): Promise<void> {
    await this.authorizedFetch("/api/teams/me/captain", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playerId }),
    });
  }

  /** Capitaine : retire un membre, qui perd sa sélection dans les duels pas encore commencés. */
  async removeTeamMember(playerId: string): Promise<void> {
    await this.authorizedFetch(
      `/api/teams/me/members/${encodeURIComponent(playerId)}`,
      { method: "DELETE" },
    );
  }

  /**
   * Quitte mon équipe. Le rôle d'un capitaine passe au membre le plus ancien ; au départ du
   * dernier membre, l'équipe est fermée.
   */
  async leaveTeam(): Promise<void> {
    await this.authorizedFetch("/api/teams/me/membership", {
      method: "DELETE",
    });
  }

  /** Équipes adverses dont le nom contient `search` (2 à 40 caractères), 10 au plus. */
  async searchTeams(
    search: string,
    signal?: AbortSignal,
    sort: "name" | "members" = "name",
    page = 1,
  ): Promise<{ teams: TeamSummaryDto[]; hasMore: boolean }> {
    const query = new URLSearchParams();
    if (search.trim()) query.set("search", search.trim());
    if (sort !== "name") query.set("sort", sort);
    if (page !== 1) query.set("page", String(page));
    const suffix = query.size ? `?${query}` : "";
    const response = await this.authorizedFetch(`/api/teams${suffix}`, {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return {
      teams: requireValid(
        toValidList(responseField(data, "teams"), toTeamSummary),
        "Recherche d’équipes invalide.",
      ),
      hasMore: responseField(data, "hasMore") === true,
    };
  }
}
