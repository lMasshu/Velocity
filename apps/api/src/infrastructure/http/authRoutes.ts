import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { AuthChallenges, type AuthChallengeRepository } from '../../core/services/authChallenges.js';
import type { NativeGoogleVerifier } from '../auth/googleNativeIdentityVerifier.js';
import {
  AuthService,
  GoogleIdentityConflictError,
  EmailAlreadyUsedError,
  type IGoogleIdentityVerifier,
  InvalidCredentialsError,
  UnverifiedGoogleEmailError,
  UsernameTakenError,
} from '../../core/services/authService.js';
import { type Player, activeAccountRestriction, toPlayerProfile } from '../../core/entities/player.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';
import {
  InvalidPasswordResetTokenError,
  PASSWORD_RESET_TOKEN_PATTERN,
  type PasswordResetService,
} from '../../core/services/passwordReset.js';
import { firstIssue } from './commonSchemas.js';

export const MIN_PASSWORD_LENGTH = 12;

const emailSchema = z
  .string({ error: "L'e-mail est obligatoire" })
  .trim()
  .max(254, 'E-mail trop long')
  .email('E-mail invalide');

/** Même politique à l'inscription et à la réinitialisation (voir `evaluatePassword()` côté mobile). */
const newPasswordSchema = z
  .string({ error: 'Le mot de passe est obligatoire' })
  .min(MIN_PASSWORD_LENGTH, `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères`)
  .max(128, 'Le mot de passe est trop long (128 caractères maximum)')
  .regex(/[A-Z]/, 'Le mot de passe doit contenir au moins une lettre majuscule')
  .regex(/[a-z]/, 'Le mot de passe doit contenir au moins une lettre minuscule')
  .regex(/[0-9]/, 'Le mot de passe doit contenir au moins un chiffre')
  .regex(/[^A-Za-z0-9]/, 'Le mot de passe doit contenir au moins un caractère spécial')
  .refine((value) => value.trim().length > 0, 'Le mot de passe ne peut pas être vide');

const registerSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
  username: z
    .string({ error: 'Le pseudo est obligatoire' })
    .trim()
    .min(3, 'Le pseudo doit contenir au moins 3 caractères')
    .max(40, 'Le pseudo doit contenir au plus 40 caractères')
    .regex(/^[A-Za-z0-9_.-]+$/, 'Le pseudo ne peut contenir que lettres, chiffres, _ . -'),
});

const loginSchema = z.object({
  email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(128),
});

const forgotPasswordSchema = z.object({ email: emailSchema });

const resetPasswordSchema = z.object({
  token: z.string().regex(PASSWORD_RESET_TOKEN_PATTERN, 'Lien de réinitialisation invalide'),
  password: newPasswordSchema,
});

/** Réponse identique que l'adresse désigne un compte ou non. */
export const PASSWORD_RESET_REQUESTED =
  'Si un compte existe pour cette adresse, un e-mail vient d’être envoyé.';
const PASSWORD_RESET_UNAVAILABLE =
  'La réinitialisation du mot de passe n’est pas disponible pour le moment.';

const googleSchema = z.object({
  idToken: z.string().min(20).max(8192),
});

/** Ouvre une session : jeton signé et profil du joueur. */
export type SessionFactory = (
  player: Player,
  authenticatedAt?: number | null,
) => { token: string; player: ReturnType<typeof toPlayerProfile> };

export interface AuthRoutesOptions {
  authService: AuthService;
  playerRepo: IPlayerRepository;
  sessionFor: SessionFactory;
  /** Absent = connexion Google désactivée. */
  googleVerifier: IGoogleIdentityVerifier | null;
  nativeGoogleVerifier?: NativeGoogleVerifier;
  authChallengeRepo?: AuthChallengeRepository;
  /** Absent = mot de passe oublié indisponible (503). */
  passwordReset?: PasswordResetService;
  /** Tentatives d'authentification autorisées par minute et par adresse IP. */
  rateLimitPerMinute: number;
}

/** Inscription, connexion, Google (web et natif) et association Google. */
export function registerAuthRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  options: AuthRoutesOptions,
): void {
  const { authService, playerRepo, sessionFor, googleVerifier, nativeGoogleVerifier } = options;
  const authRateLimit = {
    rateLimit: { max: options.rateLimitPerMinute, timeWindow: '1 minute' },
  };
  const challenges = options.authChallengeRepo && new AuthChallenges(options.authChallengeRepo);

  // 2. Authentification
  app.post('/api/auth/register', { config: authRateLimit }, async (req, reply) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    try {
      const player = await authService.register(parsed.data);
      return reply.status(201).send(sessionFor(player));
    } catch (err) {
      if (err instanceof EmailAlreadyUsedError || err instanceof UsernameTakenError) {
        return reply.status(409).send({ error: err.message });
      }
      throw err;
    }
  });

  // Mot de passe oublié. La limite par IP s'ajoute au quota par compte du service
  // (PASSWORD_RESET_MAX_PER_WINDOW liens par heure, au-delà aucun envoi).
  app.post('/api/auth/password/forgot', { config: authRateLimit }, async (req, reply) => {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: firstIssue(parsed.error) });
    const { passwordReset } = options;
    if (!passwordReset) return reply.status(503).send({ error: PASSWORD_RESET_UNAVAILABLE });
    // Traitée après la réponse : sa durée ne dit pas si l'adresse a un compte.
    void passwordReset.request(parsed.data.email).catch((error: unknown) => {
      req.log.error({ err: error }, 'Envoi du lien de réinitialisation impossible');
    });
    return reply.status(202).send({ message: PASSWORD_RESET_REQUESTED });
  });

  app.post('/api/auth/password/reset', { config: authRateLimit }, async (req, reply) => {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: firstIssue(parsed.error) });
    const { passwordReset } = options;
    if (!passwordReset) return reply.status(503).send({ error: PASSWORD_RESET_UNAVAILABLE });
    try {
      await passwordReset.reset(parsed.data.token, parsed.data.password);
      return reply.status(204).send();
    } catch (error) {
      if (error instanceof InvalidPasswordResetTokenError) {
        return reply.status(400).send({ error: error.message, code: 'INVALID_RESET_TOKEN' });
      }
      throw error;
    }
  });

  app.post('/api/auth/login', { config: authRateLimit }, async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "L'e-mail et le mot de passe sont obligatoires" });
    }
    try {
      const player = await authService.login(parsed.data.email, parsed.data.password);
      const restriction = activeAccountRestriction(player);
      if (restriction) {
        return reply.status(403).send(restriction);
      }
      return sessionFor(player);
    } catch (err) {
      if (err instanceof InvalidCredentialsError) {
        return reply.status(401).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post('/api/auth/google', { config: authRateLimit }, async (req, reply) => {
    if (!googleVerifier) {
      return reply
        .status(503)
        .send({ error: "La connexion Google n'est pas configurée sur ce serveur" });
    }
    const parsed = googleSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Jeton Google manquant' });
    }

    let identity;
    try {
      identity = await googleVerifier.verify(parsed.data.idToken);
    } catch {
      return reply.status(401).send({ error: 'Jeton Google invalide ou expiré' });
    }
    try {
      const player = await authService.loginWithGoogle(identity);
      const restriction = activeAccountRestriction(player);
      if (restriction) {
        return reply.status(403).send(restriction);
      }
      return sessionFor(player, identity.authenticatedAt ?? null);
    } catch (err) {
      if (err instanceof EmailAlreadyUsedError) {
        return reply.status(409).send({
          code: 'GOOGLE_LINK_REQUIRED',
          error: 'Connectez-vous avec votre méthode habituelle, puis associez Google dans les paramètres du compte.',
        });
      }
      if (err instanceof UnverifiedGoogleEmailError) {
        return reply.status(403).send({ error: err.message });
      }
      throw err;
    }
  });

  if (nativeGoogleVerifier && challenges) {
    app.post('/api/auth/google/native/options', { config: authRateLimit }, async (_req, reply) => {
      const { id, nonce } = await challenges.issue('google-login', null);
      return reply.header('Cache-Control', 'no-store').send({ attemptId: id, nonce });
    });

    app.post('/api/auth/google/native', { config: authRateLimit }, async (req, reply) => {
      const parsed = googleSchema.extend({ attemptId: z.uuid() }).safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: 'Preuve Google manquante.' });

      const { attemptId, idToken } = parsed.data;
      const challenge = await challenges.read(attemptId, 'google-login', null);
      const invalid = () => reply.status(401).send({ error: 'Preuve Google invalide ou expirée.' });
      if (!challenge) return invalid();
      let identity;
      try {
        identity = await nativeGoogleVerifier.verify(idToken, challenge.nonce);
      } catch {
        return invalid();
      }
      if (!(await challenges.consume(attemptId, 'google-login', null))) return invalid();

      try {
        const { player, created } = await authService.loginWithNativeGoogle(identity);
        const restriction = activeAccountRestriction(player);
        return restriction ? reply.status(403).send(restriction) : { ...sessionFor(player), created };
      } catch (error) {
        if (error instanceof EmailAlreadyUsedError) {
          return reply.status(409).send({
            code: 'GOOGLE_LINK_REQUIRED',
            error: 'Connectez-vous avec votre méthode habituelle, puis associez Google dans les paramètres du compte.',
          });
        }
        if (error instanceof UnverifiedGoogleEmailError) {
          return reply.status(403).send({ error: error.message });
        }
        throw error;
      }
    });

    app.post('/api/auth/google/link/options', { config: authRateLimit, preHandler: authenticate }, async (req, reply) => {
      if (!(await playerRepo.findById(req.user.sub))) {
        return reply.status(401).send({ error: 'Authentification requise.' });
      }
      const { id, nonce } = await challenges.issue('google-link', req.user.sub);
      return reply.header('Cache-Control', 'no-store').send({ attemptId: id, nonce });
    });
  }

  app.post('/api/auth/google/link', { config: authRateLimit, preHandler: authenticate }, async (req, reply) => {
    const parsed = googleSchema.extend({
      attemptId: z.uuid().optional(),
      password: loginSchema.shape.password,
    }).safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Confirmation Google manquante.' });

    const { attemptId, idToken, password } = parsed.data;
    const player = await playerRepo.findById(req.user.sub);
    if (!player) return reply.status(401).send({ error: 'Authentification requise.' });
    const invalid = () => reply.status(403).send({ error: 'Impossible de confirmer cette association Google.' });
    let identity;
    try {
      const confirmed = await authService.login(player.email, password);
      if (confirmed.id !== player.id || activeAccountRestriction(confirmed)) return invalid();
      if (attemptId) {
        const attempt = await challenges?.read(attemptId, 'google-link', player.id);
        if (!attempt || !nativeGoogleVerifier || !challenges) return invalid();
        identity = await nativeGoogleVerifier.verify(idToken, attempt.nonce);
        if (!(await challenges.consume(attemptId, 'google-link', player.id))) return invalid();
      } else {
        if (!googleVerifier) return invalid();
        identity = await googleVerifier.verify(idToken, true);
      }
    } catch {
      return invalid();
    }

    try {
      return toPlayerProfile(await authService.linkGoogle(player, identity));
    } catch (error) {
      if (error instanceof GoogleIdentityConflictError || error instanceof UnverifiedGoogleEmailError) {
        return reply.status(409).send({ error: error.message });
      }
      throw error;
    }
  });
}
