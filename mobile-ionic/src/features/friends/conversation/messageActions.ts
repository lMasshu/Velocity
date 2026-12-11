import { ApiError } from "../../../services/apiClient";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import type {
  ConversationMessageEntry,
  ConversationQuote,
} from "./conversationEntry";

/** Délai pendant lequel un message se modifie, comme côté API. Le serveur tranche. */
export const MESSAGE_EDIT_WINDOW_MS = 15 * 60 * 1000;

/** Longueur des extraits : citation de la barre de réponse et en-tête du menu. */
const EXCERPT_LENGTH = 120;

/** Action du menu d’un message, dans l’ordre d’affichage. */
export type MessageAction = "reply" | "copy" | "quote" | "edit" | "delete";

export const MESSAGE_ACTION_LABELS: Record<MessageAction, string> = {
  reply: "Répondre",
  copy: "Copier",
  quote: "Voir le message cité",
  edit: "Modifier",
  delete: "Supprimer pour tout le monde",
};

/**
 * Actions permises sur un message : aucune sur un message supprimé ; répondre et copier sur
 * tous les autres ; revoir le message cité s’il est chargé ; modifier mes messages de moins de
 * 15 minutes (horloge de l’appareil, le serveur tranche) et supprimer les miens.
 */
export function messageActions(
  entry: ConversationMessageEntry,
  options: { mine: boolean; quoteLoaded: boolean; now: number },
): MessageAction[] {
  if (entry.deleted) return [];

  const actions: MessageAction[] = ["reply", "copy"];
  if (options.quoteLoaded && entry.replyTo?.state !== "unavailable") {
    actions.push("quote");
  }
  if (options.mine && canStillEdit(entry.createdAt, options.now)) {
    actions.push("edit");
  }
  if (options.mine) actions.push("delete");
  return actions;
}

/** Message envoyé il y a moins de 15 minutes, d’après l’horloge de l’appareil. */
export function canStillEdit(createdAt: string, now: number): boolean {
  const age = now - Date.parse(createdAt);
  return Number.isFinite(age) && age < MESSAGE_EDIT_WINDOW_MS;
}

/** Extrait sur une ligne : sauts de ligne remplacés, coupé par des points de suspension. */
export function excerpt(text: string, length = EXCERPT_LENGTH): string {
  const line = text.replace(/\s+/g, " ").trim();
  const characters = Array.from(line);
  return characters.length > length
    ? `${characters.slice(0, length - 1).join("")}…`
    : line;
}

/** Texte de la citation : l’extrait, ou l’état du message cité. */
export function quoteText(quote: ConversationQuote): string {
  if (quote.state === "deleted") return "Message supprimé";
  if (quote.state === "unavailable" || quote.text === null) {
    return "Message indisponible";
  }
  return excerpt(quote.text);
}

/**
 * Ligne au-dessus de la citation, façon Instagram : « Tu as répondu à Léa », « Léa t’a
 * répondu », « Léa a répondu à son message », « Hugo a répondu à Léa »…
 */
export function replyLabel(
  entry: ConversationMessageEntry,
  quote: ConversationQuote,
  myId: string,
): string {
  const mine = entry.author.id === myId;
  const quoted = quote.author;
  if (mine) {
    if (!quoted) return "Tu as répondu à un message";
    if (quoted.id === myId) return "Tu as répondu à ton message";
    return `Tu as répondu à ${quoted.username}`;
  }

  const name = entry.author.username;
  if (!quoted) return `${name} a répondu à un message`;
  if (quoted.id === myId) return `${name} t’a répondu`;
  if (quoted.id === entry.author.id) return `${name} a répondu à son message`;
  return `${name} a répondu à ${quoted.username}`;
}

/** Refus de l’API propre à un message : la conversation reste ouverte. */
export type MessageRefusal =
  | "MESSAGE_NOT_FOUND"
  | "EDIT_WINDOW_CLOSED"
  | "MESSAGE_DELETED"
  | "REPLY_UNAVAILABLE";

const MESSAGE_REFUSAL_TEXTS: Record<MessageRefusal, string> = {
  MESSAGE_NOT_FOUND: "Ce message n’existe plus.",
  EDIT_WINDOW_CLOSED: `Le délai de ${formatMetricNumber(
    MESSAGE_EDIT_WINDOW_MS / 60_000,
  )} minutes pour modifier ce message est passé.`,
  MESSAGE_DELETED: "Ce message a été supprimé.",
  REPLY_UNAVAILABLE:
    "Le message auquel tu réponds n’est plus disponible. Ton message n’a pas été envoyé.",
};

function isMessageRefusalCode(code: unknown): code is MessageRefusal {
  return (
    typeof code === "string" &&
    Object.prototype.hasOwnProperty.call(MESSAGE_REFUSAL_TEXTS, code)
  );
}

/**
 * Refus d’un seul message (`404 MESSAGE_NOT_FOUND`, `409 EDIT_WINDOW_CLOSED`,
 * `MESSAGE_DELETED`, `REPLY_UNAVAILABLE`), reconnu à son code : jamais une fermeture de la
 * conversation. `null` pour toute autre erreur.
 */
export function messageRefusalOf(error: unknown): MessageRefusal | null {
  return error instanceof ApiError && isMessageRefusalCode(error.code)
    ? error.code
    : null;
}

export function messageRefusalText(refusal: MessageRefusal): string {
  return MESSAGE_REFUSAL_TEXTS[refusal];
}
