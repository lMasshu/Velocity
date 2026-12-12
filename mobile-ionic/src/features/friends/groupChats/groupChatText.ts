import { formatMetricNumber } from "../../../services/formatMetricNumber";
import type {
  GroupChatMessageDto,
  GroupChatPlayerDto,
} from "../../../services/groupChatsDto";

/*
 * Textes des discussions de groupe, au tutoiement comme le reste de la messagerie : aperçu
 * du dernier message dans la liste, phrases des événements (création, ajout, départ,
 * renommage), compteurs. Le lecteur s'y nomme « Toi » ou « Tu ». Les pseudos ne sont jamais
 * recopiés par l'API : un auteur masqué disparaît avec son message.
 */

/** Espace insécable : un guillemet ou un deux-points ne se retrouve pas seul en début de ligne. */
const NBSP = "\u00a0";

/** Événement système d'un groupe : une ligne centrée dans la discussion, sans bulle. */
export type GroupChatEventDto = Exclude<GroupChatMessageDto, { type: "text" }>;

/** Texte cité dans une phrase, entre guillemets français : « Sortie du dimanche ». */
export function quoted(text: string): string {
  return `«${NBSP}${text}${NBSP}»`;
}

/** Auteur d'un message tel que l'affiche la messagerie : « Toi » pour le lecteur. */
export function groupChatAuthorName(
  player: GroupChatPlayerDto,
  myId: string,
): string {
  return player.id === myId ? "Toi" : player.username;
}

/**
 * Phrase d'un événement, sans point final : « Lea a créé le groupe « Sortie » », « Tu as
 * ajouté Max », « Lea t’a fait rejoindre le groupe » (tournure sans accord, le genre du
 * lecteur étant inconnu), « Sam a quitté le groupe ».
 */
export function groupChatEventText(
  event: GroupChatEventDto,
  myId: string,
): string {
  const mine = event.sender.id === myId;
  const author = mine ? "Tu as" : `${event.sender.username} a`;

  switch (event.type) {
    case "created":
      return event.text === null
        ? `${author} créé le groupe`
        : `${author} créé le groupe ${quoted(event.text)}`;
    case "renamed":
      return `${author} renommé le groupe ${quoted(event.text)}`;
    case "member_added":
      if (!mine && event.target.id === myId) {
        return `${event.sender.username} t’a fait rejoindre le groupe`;
      }
      return `${author} ajouté ${event.target.username}`;
    case "member_left":
      return `${author} quitté le groupe`;
  }
}

/**
 * Aperçu du dernier message d'un groupe : « Lea : Départ… », « Toi : … », ou la phrase
 * de l'événement. L'API n'en renvoie que les 160 premiers caractères, sans signe de coupure :
 * l'affichage ajoute ses points de suspension.
 */
export function groupChatPreview(
  message: GroupChatMessageDto | null,
  myId: string,
): string {
  if (message === null) return "Aucun message pour le moment";
  if (message.type !== "text") return groupChatEventText(message, myId);

  return `${groupChatAuthorName(message.sender, myId)}${NBSP}: ${message.text}`;
}

/** Pastille de non-lus : « 3 », puis « 9+ » au-delà de neuf, comme le bouton Messages. */
export function formatUnreadBadge(count: number): string {
  return count > 9 ? "9+" : formatMetricNumber(count);
}

/** « 1 ami », « 3 amis » : le nombre et son nom ne se séparent pas en fin de ligne. */
export function formatFriendCount(count: number): string {
  return `${formatMetricNumber(count)}${NBSP}${count > 1 ? "amis" : "ami"}`;
}
