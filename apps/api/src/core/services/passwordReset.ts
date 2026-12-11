import { createHash, randomBytes } from 'node:crypto';
import { activeAccountRestriction } from '../entities/player.js';
import type { IPlayerRepository } from '../ports/playerRepository.js';
import type {
  PasswordResetMailer,
  PasswordResetRepository,
} from '../ports/passwordResetRepository.js';
import { normalizeEmail } from './authService.js';
import { hashPassword } from './passwordHasher.js';

/** Durée de validité d'un lien de réinitialisation. */
export const PASSWORD_RESET_TTL_MS = 30 * 60_000;
/** Liens envoyés au plus à une même adresse par fenêtre glissante. */
export const PASSWORD_RESET_MAX_PER_WINDOW = 3;
export const PASSWORD_RESET_WINDOW_MS = 60 * 60_000;
/** 32 octets aléatoires encodés en base64url, sans remplissage. */
export const PASSWORD_RESET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export class InvalidPasswordResetTokenError extends Error {
  constructor() {
    super('Ce lien de réinitialisation n’est plus valide. Demandes-en un nouveau.');
    this.name = 'InvalidPasswordResetTokenError';
  }
}

export function passwordResetTokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class PasswordResetService {
  constructor(
    private readonly players: IPlayerRepository,
    private readonly resets: PasswordResetRepository,
    private readonly mailer: PasswordResetMailer,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /**
   * Envoie un lien à usage unique si l'adresse désigne un compte actif avec mot de passe.
   * Ne dit jamais si l'adresse existe : l'appelant répond de la même façon dans tous les cas.
   * Aucun envoi pour une adresse inconnue, un compte Google seul, un compte sanctionné, ou
   * au-delà de `PASSWORD_RESET_MAX_PER_WINDOW` liens par heure.
   */
  async request(email: string): Promise<void> {
    const player = await this.players.findByEmail(normalizeEmail(email));
    const now = this.clock();
    if (!player?.passwordHash || activeAccountRestriction(player, now)) return;

    const token = randomBytes(32).toString('base64url');
    const issued = await this.resets.issue({
      playerId: player.id,
      tokenHash: passwordResetTokenHash(token),
      expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
      now,
      windowStart: new Date(now.getTime() - PASSWORD_RESET_WINDOW_MS),
      maxPerWindow: PASSWORD_RESET_MAX_PER_WINDOW,
    });
    if (issued) await this.mailer.sendResetLink(player.email, token);
  }

  /**
   * Remplace le mot de passe et ferme les sessions ouvertes.
   * @throws InvalidPasswordResetTokenError lien inconnu, expiré, déjà utilisé ou remplacé
   *   par un plus récent, ou compte devenu sanctionné.
   */
  async reset(token: string, password: string): Promise<void> {
    if (!PASSWORD_RESET_TOKEN_PATTERN.test(token)) throw new InvalidPasswordResetTokenError();
    const tokenHash = passwordResetTokenHash(token);
    const playerId = await this.resets.findPlayer(tokenHash, this.clock());
    const player = playerId ? await this.players.findById(playerId) : null;
    if (!player?.passwordHash || activeAccountRestriction(player, this.clock())) {
      throw new InvalidPasswordResetTokenError();
    }
    // Le hachage prend du temps : `consume` revérifie le lien à l'instant de l'écriture.
    const passwordHash = await hashPassword(password);
    if (!(await this.resets.consume(tokenHash, passwordHash, this.clock()))) {
      throw new InvalidPasswordResetTokenError();
    }
  }
}
