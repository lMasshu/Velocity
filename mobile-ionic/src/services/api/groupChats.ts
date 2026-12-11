import {
  toGroupChatDetails,
  toGroupChatMessage,
  toGroupChatMessagePage,
  toGroupChatSummary,
  type GroupChatDetailsDto,
  type GroupChatMessagePageDto,
  type GroupChatSummaryDto,
  type GroupChatTextMessageDto,
  type NewGroupChatDto,
  type NewGroupChatMessageDto,
} from "../groupChatsDto";
import { toTeamPlayer, toValidList, type TeamPlayerDto } from "../teamsDto";
import { DuelsApi } from "./duels";
import { isSameId, requireValid, responseField } from "./validation";

const INVALID_GROUP_CHAT_RESPONSE = "Réponse de groupe invalide.";

/** `{ group }` du détail ou d'une création ; avec `groupId`, il doit s'agir de ce groupe. */
async function readGroupChatResponse(
  response: Response,
  groupId?: string,
): Promise<GroupChatDetailsDto> {
  const data: unknown = await response.json();
  const group = toGroupChatDetails(responseField(data, "group"));
  if (!group || (groupId !== undefined && !isSameId(group.id, groupId))) {
    throw new Error(INVALID_GROUP_CHAT_RESPONSE);
  }
  return group;
}

/** Message écrit d'une réponse `{ message }` (envoi, modification). */
async function readTextMessage(
  response: Response,
): Promise<GroupChatTextMessageDto> {
  const data: unknown = await response.json();
  const message = toGroupChatMessage(responseField(data, "message"));
  if (message?.type !== "text") throw new Error("Message de groupe invalide.");
  return message;
}

/** Adresse d'un groupe, ou d'une de ses sous-ressources (`/name`, `/messages`…). */
function groupChatPath(groupId: string, suffix = ""): string {
  return `/api/group-chats/${encodeURIComponent(groupId)}${suffix}`;
}

/**
 * Discussions de groupe, d'après docs/api-reference.md (« Discussions de groupe »). Un refus
 * est une `ApiError` (statut et message exact de l'API) : l'écran affiche son propre texte,
 * choisi au besoin avec `GROUP_CHAT_API_ERRORS` (groupChatsDto.ts). Une réponse illisible
 * lève une `Error`. Les corps ne recopient que les champs du contrat et les requêtes sans
 * corps n'envoient pas de Content-Type.
 */
export class GroupChatsApi extends DuelsApi {
  /** Amis réciproques à ajouter à un groupe (ni bloqués, ni sanctionnés), par pseudo. */
  async getMutualFriends(signal?: AbortSignal): Promise<TeamPlayerDto[]> {
    const response = await this.authorizedFetch("/api/friends/mutual", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toValidList(responseField(data, "friends"), toTeamPlayer),
      "Liste d’amis invalide.",
    );
  }

  /** Mes groupes, du plus récemment actif au plus ancien (100 au plus, sans pagination). */
  async getGroupChats(signal?: AbortSignal): Promise<GroupChatSummaryDto[]> {
    const response = await this.authorizedFetch("/api/group-chats", {
      method: "GET",
      signal,
    });
    const data: unknown = await response.json();
    return requireValid(
      toValidList(responseField(data, "groups"), toGroupChatSummary),
      "Liste des groupes invalide.",
    );
  }

  /**
   * Crée un groupe avec 2 à 24 amis réciproques. Un réessai avec le même `clientGroupId` et
   * le même contenu renvoie le même groupe, sans en créer un second.
   */
  async createGroupChat(
    group: NewGroupChatDto,
    signal?: AbortSignal,
  ): Promise<GroupChatDetailsDto> {
    const response = await this.authorizedFetch("/api/group-chats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientGroupId: group.clientGroupId,
        name: group.name,
        memberIds: [...group.memberIds],
      }),
      signal,
    });
    return readGroupChatResponse(response);
  }

  /** Détail d'un groupe dont je suis membre : nom actuel et membres que je vois. */
  async getGroupChat(
    groupId: string,
    signal?: AbortSignal,
  ): Promise<GroupChatDetailsDto> {
    const response = await this.authorizedFetch(groupChatPath(groupId), {
      method: "GET",
      signal,
    });
    return readGroupChatResponse(response, groupId);
  }

  /** Renomme le groupe ; son nom actuel ne change rien et n'ajoute aucun événement. */
  async renameGroupChat(
    groupId: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(groupChatPath(groupId, "/name"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
      signal,
    });
  }

  /** Ajoute 1 à 24 de mes amis réciproques ; ceux qui sont déjà membres sont ignorés. */
  async addGroupChatMembers(
    groupId: string,
    playerIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(groupChatPath(groupId, "/members"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playerIds: [...playerIds] }),
      signal,
    });
  }

  /**
   * Quitte le groupe, supprimé au départ du dernier membre. Un `404` signale un départ déjà
   * fait (`GROUP_CHAT_API_ERRORS.groupNotFound`), que l'écran traite comme réussi.
   */
  async leaveGroupChat(groupId: string, signal?: AbortSignal): Promise<void> {
    await this.authorizedFetch(groupChatPath(groupId, "/members/me"), {
      method: "DELETE",
      signal,
    });
  }

  /**
   * Page de la discussion, du plus ancien au plus récent : la plus récente sans `before`,
   * sinon celle qui précède ce repère (`nextCursor` de la page précédente).
   */
  async getGroupChatMessages(
    groupId: string,
    before?: string,
    signal?: AbortSignal,
  ): Promise<GroupChatMessagePageDto> {
    const query = before ? `?${new URLSearchParams({ before })}` : "";
    const response = await this.authorizedFetch(
      groupChatPath(groupId, `/messages${query}`),
      { method: "GET", signal },
    );
    const data: unknown = await response.json();
    return requireValid(
      toGroupChatMessagePage(data),
      "Historique de groupe invalide.",
    );
  }

  /**
   * Envoie un message et renvoie celui que l'API a enregistré. Le même `clientMessageId` avec
   * le même texte renvoie le même message : réessayer avec la même paire.
   */
  async sendGroupChatMessage(
    groupId: string,
    message: NewGroupChatMessageDto,
    signal?: AbortSignal,
  ): Promise<GroupChatTextMessageDto> {
    const response = await this.authorizedFetch(
      groupChatPath(groupId, "/messages"),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Le corps est strict : `replyToId` n'est transmis que pour une réponse.
        body: JSON.stringify({
          clientMessageId: message.clientMessageId,
          text: message.text,
          ...(message.replyToId === undefined
            ? {}
            : { replyToId: message.replyToId }),
        }),
        signal,
      },
    );
    return readTextMessage(response);
  }

  /**
   * Modifie un de mes messages de moins de 15 minutes (texte passé par
   * `normalizeGroupChatMessageText`) et renvoie le message enregistré. Refus propres au
   * message : `MESSAGE_NOT_FOUND`, `EDIT_WINDOW_CLOSED`, `MESSAGE_DELETED`.
   */
  async editGroupChatMessage(
    groupId: string,
    messageId: string,
    text: string,
    signal?: AbortSignal,
  ): Promise<GroupChatTextMessageDto> {
    const response = await this.authorizedFetch(
      groupChatPath(groupId, `/messages/${encodeURIComponent(messageId)}`),
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal,
      },
    );
    const message = await readTextMessage(response);
    if (!isSameId(message.id, messageId)) {
      throw new Error("Message de groupe invalide.");
    }
    return message;
  }

  /** Supprime un de mes messages pour tout le monde ; déjà supprimé, rien ne change. */
  async deleteGroupChatMessage(
    groupId: string,
    messageId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(
      groupChatPath(groupId, `/messages/${encodeURIComponent(messageId)}`),
      { method: "DELETE", signal },
    );
  }

  /**
   * Repère de lecture : tout message jusqu'à `through` compris est lu ; un repère plus ancien
   * ne fait rien reculer. Un `404` peut ne viser que le message : l'écran l'ignore.
   */
  async markGroupChatRead(
    groupId: string,
    through: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(groupChatPath(groupId, "/read-state"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ through }),
      signal,
    });
  }

  /** « En train d'écrire » : signal aux autres membres, rien n'est stocké (`204`). */
  async sendGroupChatTyping(
    groupId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.authorizedFetch(groupChatPath(groupId, "/typing"), {
      method: "POST",
      signal,
    });
  }
}
