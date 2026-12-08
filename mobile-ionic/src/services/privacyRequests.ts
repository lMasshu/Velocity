export const privacyKinds = {
  access: "Accéder à mes données",
  rectification: "Corriger mes données",
  erasure: "Supprimer mon compte",
  restriction: "Limiter un traitement",
  objection: "M’opposer à un traitement",
  portability: "Obtenir des données portables",
  withdrawal: "Retirer mon consentement",
};

export type PrivacyKind = keyof typeof privacyKinds;

export const privacyStatuses = {
  awaiting_confirmation: "Confirmation par e-mail attendue",
  received: "Reçue",
  needs_information: "Complément demandé",
  extended: "Délai prolongé",
  completed: "Traitée",
  refused: "Refusée",
  erasing: "Effacement en cours",
};

export interface PrivacyRequest {
  id: string;
  kind: PrivacyKind;
  detail: string;
  status: keyof typeof privacyStatuses;
  createdAt: string;
  dueAt: string;
  response: string | null;
  supplement: string | null;
  exportExpiresAt: string | null;
}

export const PRIVACY_PATH = "/mes-donnees";
export const PRIVACY_RETURN_KEY = "velocity.privacySignInReturn";
