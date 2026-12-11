/** Motifs de signalement d'un joueur (même liste que l'API, REPORT_REASONS). */
export const REPORT_REASONS = [
  { id: "harassment", label: "Harcèlement" },
  { id: "hate", label: "Propos haineux ou insultes" },
  { id: "inappropriate", label: "Photo ou pseudo inapproprié" },
  { id: "impersonation", label: "Usurpation d'identité" },
  { id: "spam", label: "Spam ou arnaque" },
  { id: "cheating", label: "Triche (sorties falsifiées)" },
  { id: "other", label: "Autre" },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]["id"];

/** Longueur maximale des précisions (même limite que l'API). */
export const REPORT_MESSAGE_MAX_LENGTH = 1000;
