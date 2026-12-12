import type { ConversationEntry } from "./conversationEntry";

/**
 * Durée d’un groupe, mesurée depuis son premier message : au-delà, le message suivant du même
 * joueur ouvre un nouveau groupe, séparé par un espace et terminé par l’avatar reçu. Mesurée
 * d’un message au suivant, une suite d’écarts courts (2 puis 3 minutes) formait un seul bloc
 * sans limite de durée.
 */
export const GROUP_GAP_MS = 5 * 60 * 1000;

/**
 * Pause après laquelle l'heure s'affiche, centrée, au-dessus du message qui la suit. Aucune
 * heure n'apparaît sous les bulles : avec une heure de seuil, un silence de 34 minutes ne
 * laissait rien lire.
 */
export const LONG_PAUSE_MS = 15 * 60 * 1000;

export const timeFormat = new Intl.DateTimeFormat("fr-FR", {
  timeStyle: "short",
});
// « 9 décembre 2026 à 18:19 »
const dayTimeFormat = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "long",
  timeStyle: "short",
});

export type Separator = { text: string; newDay: boolean };

type Timed = Pick<ConversationEntry, "createdAt">;

function sameDay(a: Timed, b: Timed): boolean {
  return (
    new Date(a.createdAt).toDateString() ===
    new Date(b.createdAt).toDateString()
  );
}

/**
 * Repère centré au-dessus d’une ligne, comme sur Instagram : la date et l’heure à la première
 * ligne d’un jour, l’heure seule après une longue pause, rien sinon.
 */
export function separatorFor(
  previous: Timed | undefined,
  entry: Timed,
): Separator | null {
  const date = new Date(entry.createdAt);
  if (!previous || !sameDay(previous, entry))
    return { text: dayTimeFormat.format(date), newDay: true };
  const pause = Date.parse(entry.createdAt) - Date.parse(previous.createdAt);
  return pause >= LONG_PAUSE_MS
    ? { text: timeFormat.format(date), newDay: false }
    : null;
}

/**
 * Pour chaque ligne, si elle ouvre un groupe de bulles : un groupe réunit les messages d’un
 * même auteur, le même jour, envoyés au plus `GROUP_GAP_MS` après le premier d’entre eux.
 * Un événement (arrivée, départ, renommage) n’appartient à aucun groupe et coupe le précédent.
 * Une réponse ouvre toujours un groupe : sa citation s’affiche au-dessus, détachée des bulles
 * qui la précèdent, comme sur Instagram.
 */
export function groupStarts(entries: readonly ConversationEntry[]): boolean[] {
  let first: ConversationEntry | undefined;
  return entries.map((entry) => {
    if (entry.kind === "event") {
      first = undefined;
      return false;
    }
    const opens =
      entry.replyTo !== null ||
      first?.kind !== "message" ||
      first.author.id !== entry.author.id ||
      !sameDay(first, entry) ||
      Date.parse(entry.createdAt) - Date.parse(first.createdAt) > GROUP_GAP_MS;
    if (opens) first = entry;
    return opens;
  });
}
