/** Auteur d’un message, affiché sur les bulles reçues. */
export interface ConversationAuthor {
  id: string;
  username: string;
  /** Chemin de la photo de profil ; absent ou `null` = initiale du pseudo. */
  avatarUrl?: string | null;
  /** Cadre d’avatar équipé, dessiné autour de la photo. */
  frame?: string | null;
}

/** Message écrit par un joueur : une bulle, à droite pour le lecteur, à gauche pour les autres. */
export interface ConversationMessageEntry {
  kind: "message";
  id: string;
  createdAt: string;
  author: ConversationAuthor;
  text: string;
  /** « Vu » : lu par l’autre joueur, sur mes messages d’une conversation privée seulement. */
  seen?: boolean;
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
