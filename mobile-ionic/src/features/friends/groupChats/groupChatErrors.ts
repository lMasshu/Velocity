import { ApiError } from "../../../services/apiClient";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import {
  GROUP_CHAT_API_ERRORS,
  GROUP_CHAT_MAX_GROUPS,
  GROUP_CHAT_MAX_INITIAL_FRIENDS,
  GROUP_CHAT_MAX_MEMBERS,
  GROUP_CHAT_MIN_INITIAL_FRIENDS,
  GROUP_CHAT_NAME_MAX_LENGTH,
} from "../../../services/groupChatsDto";

/*
 * Refus des routes de groupe rendus affichables : chaque refus garde son sens, choisi d'après
 * le statut et le message exact (`GROUP_CHAT_API_ERRORS`), avec un texte propre à l'écran
 * qui l'affiche. Le limiteur (`429`)
 * et Fastify répondent en anglais : l'écran affiche alors son propre texte.
 */

export type GroupChatRefusal = keyof typeof GROUP_CHAT_API_ERRORS;

interface RefusalRule {
  /** Statut du refus dans le contrat (docs/api-reference.md, « Messages d’erreur »). */
  status: number;
  /** Message exact de l'API. */
  message: string;
  /**
   * Texte affiché ; `null` pour un refus que l'écran ignore sans rien afficher (le repère de
   * lecture), qui donnerait sinon le texte de repli.
   */
  text: string | null;
}

const MAX_GROUPS = formatMetricNumber(GROUP_CHAT_MAX_GROUPS);

const REFUSALS: Record<GroupChatRefusal, RefusalRule> = {
  groupNotFound: {
    status: 404,
    message: GROUP_CHAT_API_ERRORS.groupNotFound,
    text: "Cette discussion n’est plus disponible.",
  },
  playerNotFound: {
    status: 404,
    message: GROUP_CHAT_API_ERRORS.playerNotFound,
    text: "Un des amis choisis n’est plus disponible. Vérifie ta sélection.",
  },
  messageNotFound: {
    status: 404,
    message: GROUP_CHAT_API_ERRORS.messageNotFound,
    text: null,
  },
  notMutualFriend: {
    status: 403,
    message: GROUP_CHAT_API_ERRORS.notMutualFriend,
    text: "Un des amis choisis n’est plus un ami réciproque. Vérifie ta sélection.",
  },
  creationConflict: {
    status: 409,
    message: GROUP_CHAT_API_ERRORS.creationConflict,
    text: "Ce groupe a déjà été créé : retrouve-le dans tes groupes.",
  },
  creatorGroupLimit: {
    status: 409,
    message: GROUP_CHAT_API_ERRORS.creatorGroupLimit,
    text: `Tu fais déjà partie de ${MAX_GROUPS} groupes. Quittes-en un pour en créer un autre.`,
  },
  memberGroupLimit: {
    status: 409,
    message: GROUP_CHAT_API_ERRORS.memberGroupLimit,
    text: `Un des amis choisis fait déjà partie de ${MAX_GROUPS} groupes.`,
  },
  groupFull: {
    status: 409,
    message: GROUP_CHAT_API_ERRORS.groupFull,
    text: `Ce groupe est complet : ${formatMetricNumber(GROUP_CHAT_MAX_MEMBERS)} membres au plus.`,
  },
  messageConflict: {
    status: 409,
    message: GROUP_CHAT_API_ERRORS.messageConflict,
    text: "Ce message ne peut pas être envoyé. Modifie-le puis réessaie.",
  },
};

/** Texte affiché pour un `429` : le corps du limiteur est en anglais. */
export const GROUP_CHAT_RATE_LIMIT_MESSAGE =
  "Trop de demandes en peu de temps. Réessaie plus tard.";

/** Textes propres à une action : son refus de saisie (`400`) et son échec imprévu. */
export interface GroupChatErrorTexts {
  /** `400` : l'API refuse la saisie (chaque route a son propre message). */
  invalid: string;
  /** Réseau, panne, réponse illisible, refus imprévu. */
  fallback: string;
}

export const GROUP_CHAT_CREATION_ERRORS: GroupChatErrorTexts = {
  invalid: `Choisis un nom de 1 à ${formatMetricNumber(GROUP_CHAT_NAME_MAX_LENGTH)} caractères et de ${formatMetricNumber(GROUP_CHAT_MIN_INITIAL_FRIENDS)} à ${formatMetricNumber(GROUP_CHAT_MAX_INITIAL_FRIENDS)} amis.`,
  fallback: "Impossible de créer le groupe. Réessaie.",
};

function matches(error: ApiError, rule: RefusalRule): boolean {
  return error.status === rule.status && error.message === rule.message;
}

/** Ce refus précis de l'API : même statut et même message que le contrat. */
export function isGroupChatRefusal(
  error: unknown,
  refusal: GroupChatRefusal,
): boolean {
  return error instanceof ApiError && matches(error, REFUSALS[refusal]);
}

/**
 * Message à afficher pour l'échec d'une action de groupe : le refus de l'API, reformulé au
 * tutoiement, un texte propre pour un `429`, `texts.invalid` pour un `400`, sinon
 * `texts.fallback` (réseau, panne, réponse illisible, refus inconnu de cette version).
 */
export function groupChatErrorMessage(
  error: unknown,
  texts: GroupChatErrorTexts,
): string {
  if (!(error instanceof ApiError)) return texts.fallback;
  if (error.status === 429) return GROUP_CHAT_RATE_LIMIT_MESSAGE;
  if (error.status === 400) return texts.invalid;

  const rule = Object.values(REFUSALS).find((candidate) =>
    matches(error, candidate),
  );
  return rule?.text ?? texts.fallback;
}
