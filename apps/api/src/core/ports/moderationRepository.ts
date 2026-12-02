import type { PublicPlayer } from '../entities/player.js';

/** Motifs proposés pour signaler un joueur. */
export const REPORT_REASONS = [
  'harassment',
  'hate',
  'inappropriate',
  'impersonation',
  'spam',
  'cheating',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** Longueur maximale du message libre d'un signalement. */
export const REPORT_MESSAGE_MAX_LENGTH = 1000;

export interface NewPlayerReport {
  reporterId: string;
  reportedId: string;
  reason: ReportReason;
  /** Précisions libres du joueur, `null` s'il n'en donne pas. */
  message: string | null;
}

/** Blocages et signalements entre joueurs. */
export interface IModerationRepository {
  /**
   * Bloque `blockedId` pour `blockerId` et retire les suivis dans les deux sens,
   * en une seule opération. Sans effet si le blocage existe déjà.
   */
  block(blockerId: string, blockedId: string): Promise<void>;
  /** Lève le blocage ; `false` s'il n'existait pas. Les suivis ne sont pas rétablis. */
  unblock(blockerId: string, blockedId: string): Promise<boolean>;
  /** Joueurs bloqués par `blockerId`, du plus récent au plus ancien. */
  listBlocked(blockerId: string): Promise<PublicPlayer[]>;
  /** Joueurs à cacher à `playerId` : ceux qu'il a bloqués et ceux qui l'ont bloqué. */
  hiddenPlayerIds(playerId: string): Promise<string[]>;
  /** Enregistre un signalement, traité ensuite par l'équipe. */
  report(report: NewPlayerReport): Promise<void>;
}
