import { randomUUID } from 'node:crypto';
import {
  calculateLevel,
  DEFAULT_TRACK_MASK_METERS,
  DEFAULT_TRACK_VISIBILITY,
  type AccountVisibility,
  type CoachGoal,
  type NewPlayer,
  type Player,
  type PracticedSport,
  type TrackPrivacy,
} from '../../../core/entities/player.js';
import {
  type IPlayerRepository,
  PlayerConflictError,
} from '../../../core/ports/playerRepository.js';

/** Dépôt en mémoire : tests automatisés et développement sans PostgreSQL (données perdues au redémarrage). */
export class InMemoryPlayerRepository implements IPlayerRepository {
  private readonly players = new Map<string, Player>();

  async findById(id: string): Promise<Player | null> {
    return this.copy(this.players.get(id));
  }

  async findByEmail(email: string): Promise<Player | null> {
    const wanted = email.toLowerCase();
    return this.copy(this.find((p) => p.email.toLowerCase() === wanted));
  }

  async findByUsername(username: string): Promise<Player | null> {
    return this.copy(this.find((p) => p.username === username));
  }

  async findByAuth0Sub(auth0Sub: string): Promise<Player | null> {
    return this.copy(this.find((p) => p.auth0Sub === auth0Sub));
  }

  async create(input: NewPlayer): Promise<Player> {
    if (this.find((p) => p.email.toLowerCase() === input.email.toLowerCase())) {
      throw new PlayerConflictError('email');
    }
    if (this.find((p) => p.username === input.username)) throw new PlayerConflictError('username');
    if (input.auth0Sub && this.find((p) => p.auth0Sub === input.auth0Sub)) {
      throw new PlayerConflictError('auth0Sub');
    }
    const player: Player = {
      ...input,
      id: randomUUID(),
      level: 1,
      experience: 0,
      coachEnabled: input.coachEnabled ?? false,
      coachGoal: input.coachGoal ?? { text: null, raceDate: null },
      createdAt: new Date(),
      // Comme la base : carte cachée, 200 m, et une graine propre au compte.
      trackPrivacy: {
        visibility: DEFAULT_TRACK_VISIBILITY,
        maskMeters: DEFAULT_TRACK_MASK_METERS,
        seed: randomUUID(),
      },
      sessionVersion: 0,
    };
    this.players.set(player.id, player);
    return { ...player };
  }

  async linkAuth0Sub(id: string, auth0Sub: string): Promise<Player> {
    if (this.find((p) => p.auth0Sub === auth0Sub && p.id !== id)) {
      throw new PlayerConflictError('auth0Sub');
    }
    return this.update(id, (p) => {
      if (p.auth0Sub !== null && p.auth0Sub !== auth0Sub) throw new PlayerConflictError('auth0Sub');
      return { ...p, auth0Sub };
    });
  }

  async addExperience(id: string, xpDelta: number): Promise<Player> {
    return this.update(id, (p) => {
      const experience = p.experience + xpDelta;
      return { ...p, experience, level: calculateLevel(experience).level };
    });
  }

  async updatePracticedSport(id: string, sport: PracticedSport | null): Promise<Player> {
    return this.update(id, (p) => ({ ...p, practicedSport: sport }));
  }

  async updateAccountVisibility(id: string, visibility: AccountVisibility): Promise<Player> {
    return this.update(id, (p) => ({ ...p, accountVisibility: visibility }));
  }

  async updateTrackPrivacy(
    id: string,
    settings: Pick<TrackPrivacy, 'visibility' | 'maskMeters'>,
  ): Promise<Player> {
    return this.update(id, (p) => ({
      ...p,
      trackPrivacy: { seed: p.trackPrivacy?.seed ?? randomUUID(), ...settings },
    }));
  }

  async updateReadReceipts(id: string, enabled: boolean): Promise<Player> {
    return this.update(id, (p) => ({ ...p, readReceipts: enabled }));
  }

  async updateCoachSettings(
    id: string,
    settings: { coachEnabled?: boolean; coachGoal?: CoachGoal },
  ): Promise<Player> {
    return this.update(id, (p) => ({
      ...p,
      coachEnabled:
        settings.coachEnabled !== undefined ? settings.coachEnabled : p.coachEnabled,
      coachGoal: settings.coachGoal !== undefined ? { ...settings.coachGoal } : p.coachGoal,
    }));
  }

  /** Tous les joueurs (copies), pour le dépôt social en mémoire. */
  all(): Player[] {
    return Array.from(this.players.values(), (p) => ({ ...p }));
  }

  /** Date de la photo de profil (tenue à jour par le dépôt de photos en mémoire). */
  setAvatarUpdatedAt(id: string, avatarUpdatedAt: Date | null): void {
    this.update(id, (p) => ({ ...p, avatarUpdatedAt }));
  }

  /** Graine du masquage des tracés (pour les tests) : rend le disque masqué reproductible. */
  setTrackMaskSeed(id: string, seed: string): void {
    this.update(id, (p) => ({
      ...p,
      trackPrivacy: { ...(p.trackPrivacy ?? { visibility: DEFAULT_TRACK_VISIBILITY, maskMeters: DEFAULT_TRACK_MASK_METERS }), seed },
    }));
  }

  /** État de modération du compte (pour les tests / aperçu en mémoire). */
  setModerationStatus(
    id: string,
    status: 'active' | 'suspended' | 'banned',
    suspendedUntil: Date | null = null,
    moderationNote: string | null = null,
  ): void {
    this.update(id, (p) => ({
      ...p,
      accountStatus: status,
      suspendedUntil,
      moderationNote,
    }));
  }

  /**
   * Remplace le mot de passe d'un compte qui en a un et ferme ses sessions, comme
   * `PgPasswordResetRepository.consume` ; `false` pour un compte inconnu ou Google seul.
   */
  replacePassword(id: string, passwordHash: string): boolean {
    const player = this.players.get(id);
    if (!player?.passwordHash) return false;
    this.update(id, (p) => ({
      ...p,
      passwordHash,
      sessionVersion: (p.sessionVersion ?? 0) + 1,
    }));
    return true;
  }

  private find(predicate: (player: Player) => boolean): Player | undefined {
    return Array.from(this.players.values()).find(predicate);
  }

  private update(id: string, change: (player: Player) => Player): Player {
    const player = this.players.get(id);
    if (!player) throw new Error(`Player ${id} not found`);
    const updated = change(player);
    this.players.set(id, updated);
    return { ...updated };
  }

  private copy(player: Player | undefined): Player | null {
    return player ? { ...player } : null;
  }
}
