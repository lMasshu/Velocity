import { randomUUID } from 'node:crypto';
import { validateRecording } from './recordingValidation.js';
import type {
  Activity,
  ActivityListItem,
  ActivitySummary,
  CreateActivityInput,
} from '../entities/activity.js';

/** Garde-fou : bien au-delà d'une année d'entraînement quotidien biquotidien. */
export const MAX_SUMMARIES_PER_PERIOD = 2000;
import {
  DuplicateActivityError,
  type IActivityRepository,
  type PersistActivity,
} from '../ports/activityRepository.js';
import type { IPlayerRepository } from '../ports/playerRepository.js';
import type { IEventPublisher } from '../ports/eventPublisher.js';
import type { IActivityRejectionLogger } from '../ports/adminRepository.js';
import type { AntiCheatService } from './antiCheatService.js';
import { DEFAULT_PRIVACY_RADIUS_METERS, type PrivacyRadiusMeters } from './activitySeries.js';
import { computeActivityXp } from './xpRules.js';

/**
 * Résultat du traitement d'une activité sportive terminée.
 */
export interface RecordActivityResult {
  /** Activité enregistrée */
  activity: Activity;
  /** Points d'expérience gagnés lors de cette sortie */
  xpEarned: number;
  /** Niveau du joueur avant la sortie */
  previousLevel: number;
  /** Niveau du joueur après application de l'XP */
  newLevel: number;
  /** Indique si le joueur a franchi un palier de niveau */
  levelUp: boolean;
  /** Total cumulé d'expérience du joueur */
  totalExperience: number;
}

export { DuplicateActivityError };

export class ActivityRejectedError extends Error {}

/**
 * Service orchestrant l'enregistrement des courses et la progression RPG.
 *
 * 1. Filtre la sortie via l'AntiCheatService.
 * 2. Persiste l'activité et crédite l'XP ensemble ; l'XP suit le temps actif
 *    et l'état du joueur lu dans la même transaction (barème : xpRules.ts).
 * 4. Diffuse un événement 'activity.completed' après la persistance.
 */
export class ActivityService {
  constructor(
    private readonly activityRepo: IActivityRepository,
    private readonly playerRepo: IPlayerRepository,
    private readonly eventPublisher: IEventPublisher,
    private readonly antiCheat: AntiCheatService,
    private readonly persistActivity: PersistActivity,
    private readonly rejectionLogger?: IActivityRejectionLogger,
  ) {}

  /**
   * Enregistre une activité sportive, applique la progression RPG et publie l'effort.
   *
   * @throws DuplicateActivityError si la séance de montre a déjà été importée
   * @throws Error si l'anti-triche échoue ou si le joueur n'existe pas
   */
  async recordActivity(
    input: CreateActivityInput,
  ): Promise<RecordActivityResult> {
    if (input.clientActivityId) {
      const existing = await this.activityRepo.findById(input.clientActivityId);
      if (existing?.playerId === input.playerId) return this.replayedActivity(existing);
    }
    // 0. Dédoublonnage des imports de montre (avant tout gain d'XP).
    // La contrainte UNIQUE de la table `activities` reste le garde-fou en cas d'envois simultanés.
    if (input.external) {
      const existing = await this.activityRepo.findByExternalRef(
        input.playerId,
        input.external,
      );
      if (existing) throw new DuplicateActivityError(existing.id);
    }

    const recordingValidation = validateRecording(input);
    if (!recordingValidation.isValid)
      throw new ActivityRejectedError(recordingValidation.reason);
    // 1. Contrôle Anti-triche
    const validation = this.antiCheat.validateActivity(input);
    if (!validation.isValid) {
      if (this.rejectionLogger) {
        const speedKmh =
          input.durationSeconds > 0
            ? Math.min(99999.9, Math.round((input.distanceMeters / input.durationSeconds) * 3.6 * 10) / 10)
            : null;
        try {
          await this.rejectionLogger.recordActivityRejection({
            playerId: input.playerId,
            activityType: input.activityType,
            distanceMeters: Math.max(0, Math.round(input.distanceMeters)),
            durationSeconds: Math.max(0, Math.round(input.durationSeconds)),
            speedKmh,
            reason: validation.reason ?? 'Anti-cheat validation failed',
          });
        } catch {
          // Journalisation best-effort : un échec d'écriture ne doit jamais masquer ni bloquer le refus client.
        }
      }
      throw new ActivityRejectedError(`Anti-cheat validation failed: ${validation.reason}`);
    }

    // 2. Récupération du joueur
    const player = await this.playerRepo.findById(input.playerId);
    if (!player) {
      throw new Error(`Player ${input.playerId} not found`);
    }

    const activity: Activity = {
      id: input.clientActivityId ?? randomUUID(),
      playerId: input.playerId,
      activityType: input.activityType,
      startedAt: input.startedAt,
      endedAt: input.endedAt,
      durationSeconds: input.durationSeconds,
      distanceMeters: input.distanceMeters,
      elevationGainMeters: input.elevationGainMeters || 0,
      coordinates: input.coordinates,
      ...(input.recording ? { recording: input.recording } : {}),
      ...(input.external ? { external: input.external } : {}),
      // Téléphone ou montre : rayon par défaut, gardé pour la future carte des amis (#120).
      privacyRadiusMeters: DEFAULT_PRIVACY_RADIUS_METERS,
      createdAt: new Date(),
    };

    // 3. XP au temps actif, calculée pendant l'enregistrement (barème : xpRules.ts).
    let persisted: Awaited<ReturnType<PersistActivity>>;
    try {
      persisted = await this.persistActivity(activity, (context) =>
        computeActivityXp(activity, context),
      );
    } catch (error) {
      if (input.clientActivityId) {
        const existing = await this.activityRepo.findById(input.clientActivityId);
        if (existing?.playerId === input.playerId) return this.replayedActivity(existing);
        if (existing) throw new ActivityRejectedError('Identifiant de course indisponible.');
      }
      throw error;
    }

    const { activity: savedActivity, player: updatedPlayer } = persisted;
    const xpEarned = savedActivity.xpEarned ?? 0;
    const previousLevel = player.level;
    const newLevel = updatedPlayer.level;
    const levelUp = newLevel > previousLevel;
    const newTotalExperience = updatedPlayer.experience;

    // Publication après la validation de l'enregistrement.
    await this.eventPublisher.publish('activity.completed', {
      activityId: savedActivity.id,
      playerId: savedActivity.playerId,
      activityType: savedActivity.activityType,
      distanceMeters: savedActivity.distanceMeters,
      durationSeconds: savedActivity.durationSeconds,
      elevationGainMeters: savedActivity.elevationGainMeters,
      xpEarned,
      newLevel,
      timestamp: savedActivity.endedAt.toISOString(),
    });

    return {
      activity: savedActivity,
      xpEarned,
      previousLevel,
      newLevel,
      levelUp,
      totalExperience: newTotalExperience,
    };
  }

  private async replayedActivity(activity: Activity): Promise<RecordActivityResult> {
    const player = await this.playerRepo.findById(activity.playerId);
    if (!player) throw new Error('Joueur introuvable.');
    return {
      activity, xpEarned: 0, previousLevel: player.level, newLevel: player.level,
      levelUp: false, totalExperience: player.experience,
    };
  }

  /**
   * Récupère l'historique des activités d'un joueur, triées par date décroissante,
   * sans leur enregistrement brut (voir `getActivityById` pour le détail).
   */
  async getPlayerActivities(playerId: string, limit = 20): Promise<ActivityListItem[]> {
    return this.activityRepo.findByPlayerId(playerId, limit);
  }

  /** Résumés des activités commencées dans [from, to[ (statistiques par période). */
  async getPlayerActivitySummaries(
    playerId: string,
    from: Date,
    to: Date,
  ): Promise<ActivitySummary[]> {
    return this.activityRepo.findSummariesBetween(
      playerId,
      from,
      to,
      MAX_SUMMARIES_PER_PERIOD,
    );
  }

  /**
   * Récupère le détail d'une activité par son identifiant unique.
   */
  async getActivityById(id: string): Promise<Activity | null> {
    return this.activityRepo.findById(id);
  }

  /**
   * Change le rayon à masquer autour du départ et de l'arrivée d'une sortie du joueur.
   * Il est enregistré, mais pas encore appliqué : les amis ne reçoivent aucune position (#120).
   * @returns false si la sortie est introuvable ou appartient à un autre joueur
   */
  async updatePrivacyRadius(
    playerId: string,
    activityId: string,
    radiusMeters: PrivacyRadiusMeters,
  ): Promise<boolean> {
    return this.activityRepo.updatePrivacyRadius(playerId, activityId, radiusMeters);
  }
}
