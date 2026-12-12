import { formatMetricNumber } from "../../../services/formatMetricNumber";
import {
  GROUP_CHAT_NAME_MAX_LENGTH,
  normalizeGroupChatName,
  type GroupChatDetailsDto,
  type GroupChatSummaryDto,
} from "../../../services/groupChatsDto";

/*
 * Nom d'un groupe saisi au renommage, avec les règles de la création (GroupChatCreate) et de
 * l'API : tabulations en espaces, bords retirés, 1 à 60 caractères comptés en points de code
 * (une émoticône compte pour un), sans caractère de contrôle.
 */

const NAME_MAX = formatMetricNumber(GROUP_CHAT_NAME_MAX_LENGTH);

/** Longueur comptée comme l'API. */
export function groupChatNameLength(rawName: string): number {
  return Array.from(rawName.replace(/\t/g, " ").trim()).length;
}

/** « 12 caractères sur 60 », lu par les lecteurs d'écran à la place du compteur « 12/60 ». */
export function groupChatNameCounterLabel(length: number): string {
  const unit = length > 1 ? "caractères" : "caractère";
  return `${formatMetricNumber(length)} ${unit} sur ${NAME_MAX}`;
}

/** Compteur visible : « 12/60 ». */
export function groupChatNameCounter(length: number): string {
  return `${formatMetricNumber(length)}/${NAME_MAX}`;
}

/** Ce qui empêche d'enregistrer ce nom, dans les mots de la création ; `null` s'il convient. */
export function groupChatNameProblem(rawName: string): string | null {
  const length = groupChatNameLength(rawName);
  if (length === 0) return "Donne un nom au groupe.";
  if (length > GROUP_CHAT_NAME_MAX_LENGTH) {
    return `Raccourcis le nom : ${NAME_MAX} caractères au plus.`;
  }
  if (normalizeGroupChatName(rawName) === null) {
    return "Le nom contient un caractère non autorisé.";
  }
  return null;
}

/** Autres membres nommés au plus dans un titre composé : au-delà, « et 2 autres ». */
const NAMED_MEMBERS = 3;

/** Titre d'un groupe dont aucun autre membre n'est visible du lecteur. */
const LONELY_GROUP_TITLE = "Groupe";

/**
 * Titre d'un groupe pour son lecteur : son nom, sinon les pseudos des autres membres qu'il
 * voit, comme sur Instagram (« Hugo et Lea », « Ana, Ben, Cleo et 2 autres »). Rien n'est
 * stocké : un membre bloqué ou sanctionné disparaît du titre comme de la liste des membres.
 * `othersCount` compte aussi les membres absents de `usernames` (la liste des groupes n'en
 * donne que trois).
 */
export function groupChatTitle(
  name: string | null,
  usernames: readonly string[],
  othersCount: number = usernames.length,
): string {
  if (name !== null) return name;

  const shown = usernames.slice(0, NAMED_MEMBERS);
  const rest = Math.max(0, othersCount - shown.length);
  if (shown.length === 0) return LONELY_GROUP_TITLE;
  if (rest > 0) {
    return `${shown.join(", ")} et ${formatMetricNumber(rest)} ${rest > 1 ? "autres" : "autre"}`;
  }
  if (shown.length === 1) return shown[0];
  return `${shown.slice(0, -1).join(", ")} et ${shown[shown.length - 1]}`;
}

/** Pseudos dans l'ordre de l'API (casse ignorée), pour composer un titre avant la création. */
export function sortUsernames(usernames: readonly string[]): string[] {
  return [...usernames].sort((a, b) =>
    a.localeCompare(b, "fr-FR", { sensitivity: "base" }),
  );
}

/** Titre d'un groupe de la liste : trois autres membres au plus, le reste compté. */
export function groupChatSummaryTitle(group: GroupChatSummaryDto): string {
  return groupChatTitle(
    group.name,
    group.members.map((member) => member.username),
    group.memberCount - 1,
  );
}

/** Titre d'un groupe ouvert : les autres membres visibles, moi exclu. */
export function groupChatDetailsTitle(
  details: Pick<GroupChatDetailsDto, "name" | "members">,
): string {
  return groupChatTitle(
    details.name,
    details.members
      .filter((member) => !member.isMe)
      .map((member) => member.player.username),
  );
}
