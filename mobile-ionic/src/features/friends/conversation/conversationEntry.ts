/** Auteur d’un message, affiché sur les bulles reçues. */
export interface ConversationAuthor {
  id: string;
  username: string;
  /** Chemin de la photo de profil ; absent ou `null` = initiale du pseudo. */
  avatarUrl?: string | null;
  /** Cadre d’avatar équipé, dessiné autour de la photo. */
  frame?: string | null;
}

/**
 * Message cité au-dessus d’une réponse. `unavailable` : le lecteur ne le voit pas (antérieur à
 * son arrivée dans le groupe, auteur bloqué ou sanctionné), sans auteur ni texte.
 */
export interface ConversationQuote {
  id: string;
  /** Auteur du message cité ; null s’il est indisponible. */
  author: ConversationAuthor | null;
  /** Extrait du message cité ; null s’il est supprimé ou indisponible. */
  text: string | null;
  state: "visible" | "deleted" | "unavailable";
}

/** Message écrit par un joueur : une bulle, à droite pour le lecteur, à gauche pour les autres. */
export interface ConversationMessageEntry {
  kind: "message";
  id: string;
  createdAt: string;
  author: ConversationAuthor;
  /** Texte du message. */
  text: string;
  /** « Vu » : lu par l’autre joueur, sur mes messages d’une conversation privée seulement. */
  seen?: boolean;
  /** Modifié après son envoi : la bulle porte la mention « Modifié ». */
  edited: boolean;
  /**
   * Supprimé pour tout le monde : jamais affiché, comme sur Instagram. L’API ne renvoie plus
   * ces messages ; une API antérieure les renvoyait avec un texte de remplacement.
   */
  deleted: boolean;
  /** Message auquel celui-ci répond, cité au-dessus de la bulle. */
  replyTo: ConversationQuote | null;
}

/** Événement de la conversation (arrivée, départ, renommage) : une ligne centrée, sans bulle. */
export interface ConversationEventEntry {
  kind: "event";
  id: string;
  createdAt: string;
  /** Phrase déjà rédigée pour le lecteur, par exemple « Léa a ajouté Max ». */
  text: string;
}

/** Ligne de l’historique, traduite depuis un message de l’API par la conversation qui l’affiche. */
export type ConversationEntry =
  ConversationMessageEntry | ConversationEventEntry;
