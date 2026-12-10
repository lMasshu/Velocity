import {
  type DuelDetailDto,
  type DuelDto,
  type DuelProposalDto,
  toDuel,
  toDuelDetail,
  toValidList,
} from "../teamsDto";
import { isSameId, requireValid, responseField } from "./validation";
import { TeamsApi } from "./teams";

const INVALID_DUEL_RESPONSE = "Réponse de duel invalide.";

/** `{ duel }` du détail ou d'une écriture ; avec `duelId`, il doit s'agir de ce duel. */
async function readDuelResponse(
  response: Response,
  duelId?: string,
): Promise<DuelDetailDto> {
  const data: unknown = await response.json();
  const duel = toDuelDetail(responseField(data, "duel"));
  if (!duel || (duelId !== undefined && !isSameId(duel.id, duelId))) {
    throw new Error(INVALID_DUEL_RESPONSE);
  }
  return duel;
}

/** Adresse d'un duel, ou d'une de ses sous-ressources (`/answer`, `/selection`…). */
function duelPath(duelId: string, suffix = ""): string {
  return `/api/duels/${encodeURIComponent(duelId)}${suffix}`;
}

export class DuelsApi extends TeamsApi {
  /** Duels de mon équipe et ceux où je participe : les ouverts, puis les terminés. */
  async getDuels(signal?: AbortSignal): Promise<DuelDto[]> {
    const response = await this.authorizedFetch("/api/duels", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toValidList(responseField(data, "duels"), toDuel),
      "Liste des duels invalide.",
    );
  }

  /** Capitaine : propose un duel à une autre équipe, dont le capitaine a 48 h pour répondre. */
  async proposeDuel(proposal: DuelProposalDto): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch("/api/duels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        opponentTeamId: proposal.opponentTeamId,
        sport: proposal.sport,
        participantCount: proposal.participantCount,
      }),
    });
    return readDuelResponse(response);
  }

  /** Détail d'un duel, avec ma sélection ; un duel échu est d'abord réglé par l'API. */
  async getDuel(duelId: string, signal?: AbortSignal): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(duelPath(duelId), {
      method: "GET",
      signal,
    });
    return readDuelResponse(response, duelId);
  }

  /** Capitaine défié : accepte (préparation) ou refuse le duel proposé. */
  async answerDuel(duelId: string, accept: boolean): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(duelPath(duelId, "/answer"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accept }),
    });
    return readDuelResponse(response, duelId);
  }

  /**
   * Capitaine : remplace la sélection complète de mon côté (le mien compris s'il participe).
   * Un joueur retiré perd sa confirmation ; une sélection ne démarre jamais le duel.
   */
  async selectDuelParticipants(
    duelId: string,
    playerIds: string[],
  ): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(
      duelPath(duelId, "/selection"),
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerIds }),
      },
    );
    return readDuelResponse(response, duelId);
  }

  /** Confirme ma propre participation ; la dernière confirmation attendue démarre le duel. */
  async confirmDuelParticipation(duelId: string): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(
      duelPath(duelId, "/confirmation"),
      { method: "PUT" },
    );
    return readDuelResponse(response, duelId);
  }

  /** Retire ma confirmation avant le départ ; sans effet si je n'avais pas confirmé. */
  async withdrawDuelConfirmation(duelId: string): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(
      duelPath(duelId, "/confirmation"),
      { method: "DELETE" },
    );
    return readDuelResponse(response, duelId);
  }

  /** Capitaine de l'une des deux équipes : annule le duel avant son départ. */
  async cancelDuel(duelId: string): Promise<DuelDetailDto> {
    const response = await this.authorizedFetch(duelPath(duelId), {
      method: "DELETE",
    });
    return readDuelResponse(response, duelId);
  }
}
