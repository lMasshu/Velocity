import { isJsonObject } from "./api/validation";

/**
 * Signal du flux temps réel de la messagerie (`GET /api/messages/events`). Il ne porte que
 * des identifiants : le client relit la conversation, la boîte ou la liste par les routes
 * habituelles, qui appliquent les règles d'accès. Seul « en train d'écrire » s'affiche
 * d'après le signal lui-même.
 */
export type MessageSignal =
  /** Quelque chose a changé dans la conversation 1 à 1 avec ce joueur. */
  | { type: "conversation"; peerId: string }
  /** Quelque chose a changé dans ce groupe. */
  | { type: "group"; groupId: string }
  /** La liste de mes groupes a changé sans message lisible (ajout, retrait, suppression). */
  | { type: "groups" }
  /** Ce joueur m'écrit, en 1 à 1. */
  | { type: "typing"; peerId: string }
  /** Ce membre écrit dans ce groupe. */
  | { type: "typing"; groupId: string; playerId: string };

/** UUID tel que l'API les écrit (toute version, casse indifférente). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** Vrai si l'objet a exactement ces clés : un signal inattendu est ignoré. */
function hasKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => key in value);
}

/** Signal validé, ou null pour toute donnée inattendue. */
export function toMessageSignal(value: unknown): MessageSignal | null {
  if (!isJsonObject(value)) return null;
  const { type } = value;

  if (type === "groups") return hasKeys(value, ["type"]) ? { type } : null;

  if (type === "conversation" && hasKeys(value, ["type", "peerId"])) {
    return isId(value.peerId) ? { type, peerId: value.peerId } : null;
  }

  if (type === "group" && hasKeys(value, ["type", "groupId"])) {
    return isId(value.groupId) ? { type, groupId: value.groupId } : null;
  }

  if (type === "typing" && hasKeys(value, ["type", "peerId"])) {
    return isId(value.peerId) ? { type, peerId: value.peerId } : null;
  }

  if (type === "typing" && hasKeys(value, ["type", "groupId", "playerId"])) {
    return isId(value.groupId) && isId(value.playerId)
      ? { type, groupId: value.groupId, playerId: value.playerId }
      : null;
  }

  return null;
}

/** Données d'un événement : ses lignes `data:` réunies, null s'il n'en a aucune. */
function eventData(block: string): string | null {
  const data: string[] = [];
  for (const line of block.split("\n")) {
    // Une ligne qui commence par « : » est un commentaire (« : ping »).
    if (line.startsWith("data:")) {
      data.push(line.slice(5).replace(/^ /, ""));
    }
  }
  return data.length > 0 ? data.join("\n") : null;
}

/** Commentaire envoyé par le serveur juste avant de fermer le flux pour revérifier la session. */
const RENEWAL_COMMENT = "renouvellement";

/** Vrai si l'événement contient le commentaire « : renouvellement ». */
function announcesRenewal(block: string): boolean {
  return block
    .split("\n")
    .some(
      (line) =>
        line.startsWith(":") && line.slice(1).trim() === RENEWAL_COMMENT,
    );
}

/** Signal d'un événement complet, ou null s'il est vide, illisible ou inconnu. */
function signalOf(block: string): MessageSignal | null {
  const data = eventData(block);
  if (data === null) return null;
  try {
    return toMessageSignal(JSON.parse(data));
  } catch {
    return null;
  }
}

/**
 * Découpe le texte reçu du flux en signaux. Un événement finit par une ligne vide ; le reste
 * attend la lecture suivante, qui peut couper n'importe où.
 */
export class MessageSignalReader {
  private pending = "";

  /**
   * Le serveur a annoncé une fin normale (« : renouvellement ») : la fin du flux qui suit
   * n'est pas une panne.
   */
  renewalAnnounced = false;

  /** Ajoute un morceau du flux et renvoie les signaux valides qu'il termine. */
  push(chunk: string): MessageSignal[] {
    // Un « \r » en fin de morceau attend son « \n » dans `pending`.
    this.pending = (this.pending + chunk).replace(/\r\n/g, "\n");
    const blocks = this.pending.split("\n\n");
    this.pending = blocks.pop() ?? "";
    return blocks.flatMap((block) => {
      if (announcesRenewal(block)) this.renewalAnnounced = true;
      const signal = signalOf(block);
      return signal ? [signal] : [];
    });
  }
}
