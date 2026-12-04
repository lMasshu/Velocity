import type {
  Activity,
  ActivityListItem,
  ActivitySummary,
  ExternalActivityRef,
} from '../entities/activity.js';
import type { Player } from '../entities/player.js';
import type { PrivacyRadiusMeters } from '../services/activitySeries.js';
import type { ActivityXp, XpContext } from '../services/xpRules.js';

/**
 * Calcule l'XP d'une sortie d'après l'état du joueur lu au moment de l'enregistrer
 * (niveau, jours actifs et bonus de régularité de la semaine).
 */
export type AwardActivityXp = (context: XpContext) => ActivityXp;

/**
 * Persiste la course et le crédit d'XP comme une seule opération.
 * Le contexte d'XP est lu dans la même transaction, joueur verrouillé, pour que deux
 * envois simultanés ne déclenchent pas tous deux le bonus de régularité.
 */
export type PersistActivity = (
  activity: Activity,
  award: AwardActivityXp,
) => Promise<{ activity: Activity; player: Player }>;

/**
 * Levée quand une séance de montre a déjà été importée par ce joueur.
 * Aucune XP n'est recréditée.
 */
export class DuplicateActivityError extends Error {
  constructor(readonly existingActivityId: string) {
    super('Activity already imported');
    this.name = 'DuplicateActivityError';
  }
}

export interface IActivityRepository {
  /** @throws DuplicateActivityError si la même séance de montre est déjà enregistrée pour ce joueur */
  create(activity: Activity): Promise<Activity>;
  findById(id: string): Promise<Activity | null>;
  /** Sorties récentes du joueur, sans l'enregistrement brut : `findById` le relit au détail. */
  findByPlayerId(playerId: string, limit?: number): Promise<ActivityListItem[]>;
  /**
   * Résumés des activités commencées dans [from, to[, plus récentes d'abord.
   * Sert aux statistiques par période (semaine, mois, année).
   */
  findSummariesBetween(
    playerId: string,
    from: Date,
    to: Date,
    limit: number,
  ): Promise<ActivitySummary[]>;
  /** Activité déjà importée par ce joueur depuis la même séance de montre, sinon `null`. */
  findByExternalRef(
    playerId: string,
    ref: ExternalActivityRef,
  ): Promise<Activity | null>;
  /**
   * Change le rayon de confidentialité d'une sortie, seulement si elle appartient au joueur :
   * la propriété est vérifiée dans la même opération que l'écriture.
   * @returns false si la sortie est introuvable ou appartient à un autre joueur
   */
  updatePrivacyRadius(
    playerId: string,
    activityId: string,
    radiusMeters: PrivacyRadiusMeters,
  ): Promise<boolean>;
}
