import fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AuthChallenges, type AuthChallengeRepository } from '../../core/services/authChallenges.js';
import type { NativeGoogleVerifier } from '../auth/googleNativeIdentityVerifier.js';
import type { PgPasskeyRepository } from '../repositories/postgres/pgPasskeyRepo.js';
import { registerPasskeyRoutes } from './passkeyRoutes.js';
import { achievementProgress, achievements, achievementViews, readFeaturedAchievements, selectFeaturedAchievements } from '../../core/services/achievements.js';
import type { AchievementRepository } from '../../core/ports/achievementRepository.js';
import type { RewardRepository } from '../../core/ports/rewardRepository.js';
import { registerRewardRoutes } from './rewardRoutes.js';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import { recordingSchema } from './recordingSchema.js';
import { ACTIVITY_TYPES } from '../../core/entities/activity.js';
import { AntiCheatService } from '../../core/services/antiCheatService.js';
import { activityGpx, canExportActivityGpx } from '../../core/services/activityGpx.js';
import { PRIVACY_RADII_METERS } from '../../core/services/activitySeries.js';
import type { StravaExports } from '../../core/ports/stravaExports.js';
import {
  ActivityRejectedError,
  ActivityService,
  DuplicateActivityError,
} from '../../core/services/activityService.js';
import {
  AuthService,
  GoogleIdentityConflictError,
  EmailAlreadyUsedError,
  type IGoogleIdentityVerifier,
  InvalidCredentialsError,
  UnverifiedGoogleEmailError,
  UsernameTakenError,
} from '../../core/services/authService.js';
import {
  type Player,
  PRACTICED_SPORTS,
  ACCOUNT_VISIBILITIES,
  activeAccountRestriction,
  COACH_GOAL_MAX_LENGTH,
  toPlayerProfile,
  toPublicPlayer,
} from '../../core/entities/player.js';
import { InMemoryActivityRepository } from '../repositories/inMemory/inMemoryActivityRepo.js';
import { InMemoryPlayerRepository } from '../repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemorySocialRepository } from '../repositories/inMemory/inMemorySocialRepo.js';
import { InMemoryNotificationRepository } from '../repositories/inMemory/inMemoryNotificationRepo.js';
import { InMemoryAvatarRepository } from '../repositories/inMemory/inMemoryAvatarRepo.js';
import { InMemoryPrivateMessageRepository } from '../repositories/inMemory/inMemoryPrivateMessageRepo.js';
import type { IPrivateMessageRepository } from '../../core/ports/privateMessageRepository.js';
import { registerFriendMessagesRoutes } from './friendMessagesRoutes.js';
import { registerPushRoutes } from './pushRoutes.js';
import type { PgPushRepository } from '../repositories/postgres/pgPushRepo.js';
import { createInboxCursor } from './inboxCursor.js';
import { registerAdminRoutes } from './adminRoutes.js';
import { registerPrivacyRoutes, type PrivacyOptions } from './privacyRoutes.js';
import { registerRouteLibraryRoutes } from './routeLibraryRoutes.js';
import { registerTeamRoutes } from './teamRoutes.js';
import { TeamService } from '../../core/services/teamService.js';
import type { ITeamRepository } from '../../core/ports/teamRepository.js';
import { InMemoryTeamRepository } from '../repositories/inMemory/inMemoryTeamRepo.js';
import { registerDuelRoutes } from './duelRoutes.js';
import { DuelService } from '../../core/services/duelService.js';
import type { IDuelRepository } from '../../core/ports/duelRepository.js';
import { InMemoryDuelRepository } from '../repositories/inMemory/inMemoryDuelRepo.js';
import { RouteLibraryService } from '../../core/services/routeLibrary.js';
import type { RouteActivity, RouteLibraryRepository } from '../../core/ports/routeLibraryRepository.js';
import { InMemoryRouteLibraryRepository } from '../repositories/inMemory/inMemoryRouteLibraryRepo.js';
import type { AdminRepository, IActivityRejectionLogger } from '../../core/ports/adminRepository.js';
import {
  REPORT_MESSAGE_MAX_LENGTH,
  REPORT_REASONS,
  type IModerationRepository,
} from '../../core/ports/moderationRepository.js';
import {
  CannotModerateSelfError,
  ModerationService,
  ReportMessageRequiredError,
} from '../../core/services/moderationService.js';
import { InMemoryModerationRepository } from '../repositories/inMemory/inMemoryModerationRepo.js';
import { registerStravaRoutes, type StravaConnection } from './stravaRoutes.js';
import type { IAvatarRepository } from '../../core/ports/avatarRepository.js';
import { AvatarService, InvalidAvatarError } from '../../core/services/avatarService.js';
import type { INotificationRepository } from '../../core/ports/notificationRepository.js';
import {
  NOTIFICATIONS_DEFAULT_LIMIT,
  NOTIFICATIONS_MAX_LIMIT,
  NotificationService,
  notifyingQuestRepository,
} from '../../core/services/notificationService.js';
import { InMemoryEventPublisher } from '../events/inMemoryEventPublisher.js';
import { InMemoryCoachRepository } from '../repositories/inMemory/inMemoryCoachRepo.js';
import { CoachService, InvalidCoachGoalError } from '../../core/services/coachService.js';
import {
  OllamaClient,
  OllamaUnavailableError,
  type IOllamaClient,
} from '../../core/services/ollamaClient.js';
import {
  CannotFollowSelfError,
  FEED_DEFAULT_LIMIT,
  FEED_MAX_LIMIT,
  PlayerNotFoundError,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  SocialService,
} from '../../core/services/socialService.js';
import type { ISocialRepository } from '../../core/ports/socialRepository.js';
import type { IActivityRepository, PersistActivity } from '../../core/ports/activityRepository.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';
import type { IEventPublisher } from '../../core/ports/eventPublisher.js';
import type { ICoachRepository } from '../../core/ports/coachRepository.js';
import { confirmImportedSwim, hasSeparatedLoopCheckpoints, MemoryDailyQuestRepository, newDailyQuest, questDay, routedQuestMinimumDistance, verifiesQuest, type DailyQuestRepository } from '../../core/services/dailyQuest.js';
import { dailyQuestOffers, minimumCheckpointRatio } from '../../core/services/questConfig.js';
import type { PlayerSuggestion } from '../../core/services/playerSuggestions.js';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string; authenticatedAt?: number | null };
    user: { sub: string; authenticatedAt?: number | null };
  }
}

export interface AppDependencies {
  privacy?: PrivacyOptions;
  pushRepo?: PgPushRepository;
  achievementRepo?: AchievementRepository;
  /** Récompenses cosmétiques (#168) ; absent : routes en 503. */
  rewardRepo?: RewardRepository;
  strava?: StravaConnection;
  stravaExports?: StravaExports;
  raidQueue?: Pick<import('../repositories/postgres/pgRaidQueue.js').PgRaidQueue, 'accept' | 'get'>;
  subscribeRaidChanges?: (refresh: () => void) => () => void;
  raidRepo?: import('../../core/ports/raidRepository.js').LiveRaidRepository;
  /** Secret de signature des jetons de session (au moins 32 caractères). */
  jwtSecret: string;
  activityRepo?: IActivityRepository;
  persistActivity?: PersistActivity;
  playerRepo?: IPlayerRepository;
  coachRepo?: ICoachRepository;
  questRepo?: DailyQuestRepository;
  llmClient?: IOllamaClient;
  eventPublisher?: IEventPublisher;
  /** Amis et suggestions ; obligatoire avec des dépôts autres qu'en mémoire. */
  socialRepo?: ISocialRepository;
  /** Notifications (« X te suit ») ; obligatoire avec des dépôts autres qu'en mémoire. */
  notificationRepo?: INotificationRepository;
  /** Photos de profil ; obligatoire avec des dépôts autres qu'en mémoire. */
  avatarRepo?: IAvatarRepository;
  privateMessageRepo?: IPrivateMessageRepository;
  /** Blocages et signalements ; obligatoire avec des dépôts autres qu'en mémoire. */
  moderationRepo?: IModerationRepository;
  /** Statistiques et modération administrateur (PostgreSQL). */
  adminRepo?: AdminRepository;
  /** Bibliothèque de parcours ; obligatoire avec des activités autres qu'en mémoire. */
  routeLibraryRepo?: RouteLibraryRepository;
  /** Équipes (#150) ; obligatoire avec des joueurs, sorties ou suivis autres qu'en mémoire. */
  teamRepo?: ITeamRepository;
  /** Duels (#150) ; obligatoire avec des équipes, joueurs ou sorties autres qu'en mémoire. */
  duelRepo?: IDuelRepository;
  /**
   * Horloge des équipes et des duels (semaine UTC, heure des écritures, échéances et statut
   * présenté des duels) ; `new Date()` par défaut. Pour les tests.
   */
  teamClock?: () => Date;
  /** Journalisation best-effort des refus AntiCheatService (défaut : adminRepo si fourni). */
  rejectionLogger?: IActivityRejectionLogger;
  /** Vérificateur Auth0 pour « Continuer avec Google » ; absent = connexion Google désactivée. */
  googleVerifier?: IGoogleIdentityVerifier | null;
  nativeGoogleVerifier?: NativeGoogleVerifier;
  authChallengeRepo?: AuthChallengeRepository;
  passkeys?: { repository: PgPasskeyRepository; rpID: string; origins: string[] };
  /** Tentatives d'authentification autorisées par minute et par adresse IP. */
  authRateLimitPerMinute?: number;
  /** Origines CORS autorisées ; absent = toutes (développement local). */
  corsOrigins?: string[];
  /** true derrière le reverse proxy Nginx : l'IP client est lue dans X-Forwarded-For. */
  trustProxy?: boolean;
}

/** Durée de validité d'une session. */
export const SESSION_TTL = '7d';

const createActivitySchema = z.object({
  clientActivityId: z.string().uuid().optional(),
  activityType: z.enum(ACTIVITY_TYPES),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime(),
  durationSeconds: z.number().nonnegative(),
  distanceMeters: z.number().nonnegative(),
  // La base refuse un dénivelé négatif (CHECK) : sans ce contrôle, l'erreur sortait en 500.
  elevationGainMeters: z.number().nonnegative().optional().default(0),
  // Même plafond qu'un enregistrement ; PostGIS exige aussi des coordonnées géographiques valides.
  coordinates: z
    .array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]))
    .max(100_000)
    .optional()
    .default([]),
  recording: recordingSchema.optional(),
  external: z
    .object({
      source: z.enum(['health-connect', 'apple-health']),
      id: z.string().trim().min(1).max(200),
      deviceName: z.string().trim().min(1).max(100).optional(),
    })
    .optional(),
});

const activityParamsSchema = z.object({
  id: z.string().uuid().transform((value) => value.toLowerCase()),
});

/** Rayon à masquer autour du départ et de l'arrivée, parmi ceux proposés au joueur. */
const activityPrivacySchema = z.strictObject({
  privacyRadiusMeters: z.literal(PRIVACY_RADII_METERS),
});

export const MIN_PASSWORD_LENGTH = 12;

const emailSchema = z
  .string({ error: "L'e-mail est obligatoire" })
  .trim()
  .max(254, 'E-mail trop long')
  .email('E-mail invalide');

const registerSchema = z.object({
  email: emailSchema,
  password: z
    .string({ error: 'Le mot de passe est obligatoire' })
    .min(MIN_PASSWORD_LENGTH, `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères`)
    .max(128, 'Le mot de passe est trop long (128 caractères maximum)')
    .regex(/[A-Z]/, 'Le mot de passe doit contenir au moins une lettre majuscule')
    .regex(/[a-z]/, 'Le mot de passe doit contenir au moins une lettre minuscule')
    .regex(/[0-9]/, 'Le mot de passe doit contenir au moins un chiffre')
    .regex(/[^A-Za-z0-9]/, 'Le mot de passe doit contenir au moins un caractère spécial')
    .refine((value) => value.trim().length > 0, 'Le mot de passe ne peut pas être vide'),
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

const googleSchema = z.object({
  idToken: z.string().min(20).max(8192),
});

/** Un peu plus d'un an : couvre « l'année en cours » quel que soit le fuseau. */
const MAX_SUMMARY_SPAN_MS = 370 * 24 * 60 * 60 * 1000;

const summaryQuerySchema = z
  .object({
    from: z
      .string({ error: 'Paramètre from obligatoire (date ISO)' })
      .datetime({ offset: true, message: 'Paramètre from invalide (date ISO)' }),
    to: z
      .string({ error: 'Paramètre to obligatoire (date ISO)' })
      .datetime({ offset: true, message: 'Paramètre to invalide (date ISO)' }),
  })
  .refine((q) => Date.parse(q.to) > Date.parse(q.from), {
    message: 'to doit être postérieur à from',
  })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= MAX_SUMMARY_SPAN_MS, {
    message: 'Période trop longue (un an maximum)',
  });

/** Sport pratiqué affiché sur le profil ; `null` l'efface. */
/** Visibilité du compte pour les autres joueurs. */
const accountVisibilitySchema = z.object({
  accountVisibility: z.enum(ACCOUNT_VISIBILITIES),
});

const practicedSportSchema = z.object({
  practicedSport: z.enum(PRACTICED_SPORTS).nullable(),
});

const coachSettingsSchema = z.object({
  coachEnabled: z.boolean().optional(),
  coachGoalText: z
    .string()
    .max(COACH_GOAL_MAX_LENGTH, `Objectif trop long (${COACH_GOAL_MAX_LENGTH} caractères maximum)`)
    .nullable()
    .optional(),
  coachRaceDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date de course invalide')
    .nullable()
    .optional(),
});

const playerSearchSchema = z.object({
  q: z.string().max(40, 'Recherche trop longue (40 caractères maximum)').optional().default(''),
  limit: z.coerce
    .number()
    .int('limit doit être un entier')
    .min(1, 'limit doit être au moins 1')
    .max(SEARCH_MAX_LIMIT, `limit vaut au plus ${SEARCH_MAX_LIMIT}`)
    .optional()
    .default(SEARCH_DEFAULT_LIMIT),
});

const avatarUploadSchema = z.object({
  /** Data URL « data:image/jpeg;base64,… » (base64 d'une image de 256 Ko au plus). */
  image: z.string({ error: "L'image est obligatoire" }).max(400_000, 'Image trop lourde (256 Ko maximum).'),
});

const notificationsQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int('limit doit être un entier')
    .min(1, 'limit doit être au moins 1')
    .max(NOTIFICATIONS_MAX_LIMIT, `limit vaut au plus ${NOTIFICATIONS_MAX_LIMIT}`)
    .optional()
    .default(NOTIFICATIONS_DEFAULT_LIMIT),
});

const notificationReadStateSchema = z.object({
  /** Absent = toutes celles que le joueur voit (auteur restreint exclu, voir INotificationRepository). */
  ids: z.array(z.uuid('Identifiant de notification invalide')).max(100).optional(),
  read: z.boolean({ error: 'read doit valoir true ou false' }),
});

const feedQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int('limit doit être un entier')
    .min(1, 'limit doit être au moins 1')
    .max(FEED_MAX_LIMIT, `limit vaut au plus ${FEED_MAX_LIMIT}`)
    .optional()
    .default(FEED_DEFAULT_LIMIT),
});

/**
 * Suggestion d'ami renvoyée au client : le joueur à plat et les seuls détails de sa raison.
 * Liste blanche : un champ ajouté plus tard au cœur n'est pas exposé par accident.
 */
function suggestionResponse(suggestion: PlayerSuggestion) {
  switch (suggestion.reason) {
    case 'follows-you':
      return { ...suggestion.player, reason: suggestion.reason };
    case 'main-zone':
    case 'last-zone':
      return { ...suggestion.player, reason: suggestion.reason, activityCount: suggestion.activityCount };
    case 'mutual-friends':
      return {
        ...suggestion.player,
        reason: suggestion.reason,
        mutualCount: suggestion.mutualCount,
        viaUsername: suggestion.viaUsername,
      };
  }
}

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Données invalides';
}

export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  if (!deps?.jwtSecret || deps.jwtSecret.length < 32) {
    throw new Error('jwtSecret manquant ou trop court (32 caractères minimum)');
  }

  const app = fastify({ logger: false, trustProxy: deps.trustProxy ?? false });

  await app.register(cors, {
    origin: deps.corsOrigins ?? '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  await app.register(jwt, {
    secret: deps.jwtSecret,
    sign: { algorithm: 'HS256', expiresIn: SESSION_TTL },
    verify: { algorithms: ['HS256'] },
  });
  // Limitation activée route par route (authentification uniquement).
  await app.register(rateLimit, { global: false });

  const activityRepo = deps.activityRepo ?? new InMemoryActivityRepository();
  const playerRepo = deps.playerRepo ?? new InMemoryPlayerRepository();
  const persistActivity = deps.persistActivity ??
    (activityRepo instanceof InMemoryActivityRepository
      ? ((activity, award) => activityRepo.createWithExperience(
        activity, award, playerRepo,
      )) satisfies PersistActivity
      : undefined);
  if (!persistActivity) throw new Error('La persistance atomique des activités est obligatoire.');
  const eventPublisher = deps.eventPublisher ?? new InMemoryEventPublisher();
  const googleVerifier = deps.googleVerifier ?? null;
  const antiCheat = new AntiCheatService();
  const activityService = new ActivityService(
    activityRepo,
    playerRepo,
    eventPublisher,
    antiCheat,
    persistActivity,
    deps.rejectionLogger ?? deps.adminRepo,
  );
  const authService = new AuthService(playerRepo);
  const coachRepo = deps.coachRepo ?? new InMemoryCoachRepository();
  const llmClient = deps.llmClient ?? new OllamaClient();
  const coachService = new CoachService(
    coachRepo,
    playerRepo,
    activityRepo,
    llmClient,
  );
  const socialRepo = defaultSocialRepo(deps, playerRepo, activityRepo);
  const notificationRepo = defaultNotificationRepo(deps, playerRepo, socialRepo);
  const moderationRepo = defaultModerationRepo(deps, playerRepo, socialRepo);
  const socialService = new SocialService(
    socialRepo,
    playerRepo,
    notificationRepo,
    moderationRepo,
  );
  const moderationService = new ModerationService(moderationRepo, playerRepo, notificationRepo);
  const teamRepo = defaultTeamRepo(deps, playerRepo, activityRepo, socialRepo, moderationRepo);
  const teamService = new TeamService(
    teamRepo,
    playerRepo,
    socialRepo,
    moderationRepo,
    notificationRepo,
    { now: deps.teamClock },
  );
  const duelRepo = defaultDuelRepo(deps, teamRepo, playerRepo, activityRepo, moderationRepo, notificationRepo);
  const duelService = new DuelService(duelRepo, moderationRepo, notificationRepo, { now: deps.teamClock });
  const notificationService = new NotificationService(notificationRepo, deps.achievementRepo);
  const avatarService = new AvatarService(defaultAvatarRepo(deps, playerRepo));
  const routeLibrary = new RouteLibraryService(defaultRouteLibraryRepo(deps, activityRepo));
  /**
   * Rattache la sortie à son parcours sans retarder ni faire échouer l'enregistrement :
   * une sortie manquée est rattrapée au prochain démarrage de l'API (index.ts).
   */
  const recordRoute = async (activity: RouteActivity) => {
    try {
      await routeLibrary.recordActivity(activity);
    } catch (error) {
      console.error('Rattachement de la sortie à la bibliothèque de parcours impossible', error);
    }
  };

  const authRateLimit = {
    rateLimit: { max: deps.authRateLimitPerMinute ?? 10, timeWindow: '1 minute' },
  };

  /** Rejette (401) toute requête sans jeton signé, ou (403) si le compte est suspendu/banni. */
  const authenticate = async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.status(401).send({ error: 'Authentification requise' });
    }
    const player = await playerRepo.findById(req.user.sub);
    if (player) {
      const restriction = activeAccountRestriction(player);
      if (restriction) {
        return reply.status(403).send(restriction);
      }
    }
  };

  const sessionFor = (player: Player, authenticatedAt: number | null = Math.floor(Date.now() / 1000)) => ({
    token: app.jwt.sign({ sub: player.id, authenticatedAt }),
    player: toPlayerProfile(player),
  });
  if (deps.pushRepo) registerPushRoutes(app, authenticate, deps.pushRepo);
  registerPrivacyRoutes(app, authenticate, playerRepo, deps.privacy);

  const raidBatchSchema = z.object({
    recordingId: z.string().uuid(),
    sport: z.enum(['run', 'bike', 'swim']),
    sequence: z.number().int().min(0).max(2_147_483_647),
    samples: z.array(z.object({
      recordedAt: z.string().datetime(),
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      accuracyM: z.number().finite().nonnegative(),
      altitudeM: z.number().finite().min(-1000).max(10_000).optional(),
      period: z.number().int().nonnegative(),
    })).min(1).max(30),
  });
  const raidStreams = new Map<FastifyReply['raw'], string>();
  const refreshRaids = () => {
    for (const stream of raidStreams.keys()) {
      if (!stream.write('data: raids\n\n')) stream.end();
    }
  };
  const unsubscribeRaidChanges = deps.subscribeRaidChanges?.(refreshRaids);
  app.get('/api/raids/events', { preHandler: authenticate }, (req, reply) => {
    const playerId = req.user.sub;
    const playerStreams = [...raidStreams.values()].filter((id) => id === playerId).length;
    if (playerStreams >= 3) {
      return reply.code(429).send({ error: 'Trop de suivis de défis collectifs ouverts pour ce compte.' });
    }
    if (raidStreams.size >= 256) {
      return reply.header('Retry-After', '10').code(503).send({ error: 'Suivi des défis collectifs temporairement indisponible.' });
    }
    reply.hijack();
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) reply.raw.setHeader(name, value);
    }
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write(': connecté\n\n');
    raidStreams.set(reply.raw, playerId);
    const heartbeat = setInterval(() => reply.raw.write(': ping\n\n'), 20_000);
    reply.raw.on('close', () => {
      clearInterval(heartbeat);
      raidStreams.delete(reply.raw);
    });
  });
  app.addHook('preClose', async () => {
    unsubscribeRaidChanges?.();
    for (const stream of raidStreams.keys()) stream.end();
  });
  app.get('/api/raids', { preHandler: authenticate }, async (req, reply) => {
    const query = z.object({
      view: z.enum(['active', 'recent']).default('active'),
      zones: z.enum(['0', '1']).default('1'),
      region: z.string().regex(/^(?:none|\d{2})$/).optional(),
    }).safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: 'Vue des défis collectifs invalide' });
    return deps.raidRepo?.list(req.user.sub, query.data.view === 'recent', query.data.zones === '1', undefined, query.data.region) ?? [];
  });
  app.post('/api/raids/region', { preHandler: authenticate }, async (req, reply) => {
    const coordinates = z.object({
      longitude: z.number().min(-180).max(180),
      latitude: z.number().min(-90).max(90),
    }).safeParse(req.body);
    if (!coordinates.success) return reply.code(400).send({ error: 'Coordonnées invalides' });
    const { longitude, latitude } = coordinates.data;
    return { regionCode: await deps.raidRepo?.locateRegion?.(longitude, latitude) ?? null };
  });
  app.get('/api/raids/:raidId', { preHandler: authenticate }, async (req, reply) => {
    const params = z.object({ raidId: z.string().uuid() }).safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: 'Identifiant de défi collectif invalide' });
    const [raid] = await deps.raidRepo?.list(req.user.sub, false, true, params.data.raidId) ?? [];
    if (!raid) return reply.code(404).send({ error: 'Défi collectif introuvable' });
    return raid;
  });
  app.post('/api/raids/batches', { preHandler: authenticate }, async (req, reply) => {
    const receivedAt = new Date();
    const batch = raidBatchSchema.safeParse(req.body);
    if (!batch.success) return reply.code(400).send({ error: 'Lot GPS invalide' });
    if (deps.raidQueue) {
      let job = await deps.raidQueue.accept(req.user.sub, batch.data);
      if (!job) return reply.code(409).send({ error: 'Séquence ou contenu du lot incompatible' });
      for (let attempt = 0; job?.status === 'pending' && attempt < 8; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        job = await deps.raidQueue.get(req.user.sub, job.batchId);
      }
      if (job?.status === 'confirmed') return job.receipt;
      if (job?.status === 'rejected') return reply.code(409).send({ error: job.reason });
      return reply.code(503).send({ error: 'Lot reçu, confirmation en cours' });
    }
    if (!deps.raidRepo) return reply.code(503).send({ error: 'Défis collectifs indisponibles' });
    const receipt = await deps.raidRepo.confirm(req.user.sub, batch.data, receivedAt);
    if (!receipt) return reply.code(409).send({ error: 'Séquence ou contenu du lot incompatible' });
    if (receipt.contributions.some(({ appliedDamage }) => appliedDamage > 0)) refreshRaids();
    return receipt;
  });
  app.post('/api/raids/batches/async', { preHandler: authenticate }, async (req, reply) => {
    if (!deps.raidQueue) return reply.code(404).send({ error: 'File des défis collectifs désactivée' });
    const batch = raidBatchSchema.safeParse(req.body);
    if (!batch.success) return reply.code(400).send({ error: 'Lot GPS invalide' });
    const result = await deps.raidQueue.accept(req.user.sub, batch.data);
    if (!result) return reply.code(409).send({ error: 'Séquence ou contenu du lot incompatible' });
    return reply.code(202).send(result);
  });
  app.get('/api/raids/batches/:batchId', { preHandler: authenticate }, async (req, reply) => {
    const params = z.object({ batchId: z.string().uuid() }).safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: 'Identifiant de lot invalide' });
    const result = await deps.raidQueue?.get(req.user.sub, params.data.batchId);
    return result ?? reply.code(404).send({ error: 'Lot de contribution introuvable' });
  });

  // 0. Root info route
  app.get('/', async () => {
    return {
      service: 'stride-quest-api',
      status: 'online',
      message: "Bienvenue sur l'API REST de Velocity. Pour l'application mobile, ouvrez http://localhost:5173",
      frontendUrl: 'http://localhost:5173',
      healthcheck: '/health',
    };
  });

  // 1. Healthcheck route
  app.get('/health', async () => {
    return {
      status: 'ok',
      service: 'stride-quest-api',
      timestamp: new Date().toISOString(),
    };
  });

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

  const nativeGoogleVerifier = deps.nativeGoogleVerifier;
  const challenges = deps.authChallengeRepo && new AuthChallenges(deps.authChallengeRepo);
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

  if (deps.passkeys && deps.authChallengeRepo) {
    registerPasskeyRoutes(app, {
      rpID: deps.passkeys.rpID,
      origins: deps.passkeys.origins,
      challenges: new AuthChallenges(deps.authChallengeRepo),
      passkeys: deps.passkeys.repository,
      players: playerRepo,
      authenticate,
      sessionFor,
      googleLoginAvailable: Boolean(googleVerifier || nativeGoogleVerifier),
      rateLimit: deps.authRateLimitPerMinute ?? 10,
    });
  }

  // 3. Player routes
  app.get('/api/players/me', { preHandler: authenticate }, async (req, reply) => {
    const [player, membership] = await Promise.all([
      playerRepo.findById(req.user.sub),
      teamRepo.findMembership(req.user.sub),
    ]);
    if (!player) {
      // Compte supprimé alors que la session était encore valide.
      return reply.status(401).send({ error: 'Authentification requise' });
    }
    return {
      ...toPlayerProfile(player),
      ...(membership ? { teamName: membership.team.name } : {}),
    };
  });

  app.put('/api/players/me/visibility', { preHandler: authenticate }, async (req, reply) => {
    const parsed = accountVisibilitySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Visibilité inconnue : public ou privé.' });
    }
    if (!(await playerRepo.findById(req.user.sub))) {
      return reply.status(401).send({ error: 'Authentification requise' });
    }
    const player = await playerRepo.updateAccountVisibility(
      req.user.sub,
      parsed.data.accountVisibility,
    );
    return toPlayerProfile(player);
  });

  app.put('/api/players/me/practiced-sport', { preHandler: authenticate }, async (req, reply) => {
    const parsed = practicedSportSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Sport pratiqué inconnu.' });
    }
    if (!(await playerRepo.findById(req.user.sub))) {
      return reply.status(401).send({ error: 'Authentification requise' });
    }
    const player = await playerRepo.updatePracticedSport(req.user.sub, parsed.data.practicedSport);
    return toPlayerProfile(player);
  });

  app.get('/api/players/me/achievements', { preHandler: authenticate }, async (req, reply) => {
    const repo = deps.achievementRepo;
    if (!repo) return reply.code(503).send({ error: 'Accomplissements indisponibles.' });
    const playerId = req.user.sub;
    const [claims, facts] = await Promise.all([repo.listClaims(playerId), repo.readFacts(playerId)]);
    return { achievements: achievementViews(facts, claims), longestRunMeters: facts.longestRunMeters };
  });

  const featuredUrl = '/api/players/me/featured-achievements';
  const featuredSchema = z.strictObject({
    achievementIds: z.array(z.string().max(80)).max(3)
      .refine((ids) => new Set(ids).size === ids.length),
  });
  const knownFeaturedIds = new Set(achievements.map((item) => item.familyId ?? item.id));
  app.get(featuredUrl, { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const repo = deps.achievementRepo;
    return { featuredAchievements: repo ? await readFeaturedAchievements(repo, req.user.sub) : [] };
  });
  app.put(featuredUrl, { preHandler: authenticate }, async (req, reply) => {
    const parsed = featuredSchema.safeParse(req.body);
    if (!parsed.success || parsed.data.achievementIds.some((id) => !knownFeaturedIds.has(id))) {
      return reply.code(400).send({ error: 'Sélection de trophées invalide.' });
    }
    const repo = deps.achievementRepo;
    if (!repo) return reply.code(503).send({ error: 'Accomplissements indisponibles.' });
    const playerId = req.user.sub;
    if (!(await playerRepo.findById(playerId))) return reply.code(401).send({ error: 'Authentification requise' });
    const { achievementIds } = parsed.data;
    const [facts, claims] = await Promise.all([repo.readFacts(playerId), repo.listClaims(playerId)]);
    const featuredAchievements = selectFeaturedAchievements(achievementIds, achievementViews(facts, claims));
    if (featuredAchievements.length !== achievementIds.length) {
      return reply.code(409).send({ error: 'Trophée verrouillé.' });
    }
    await repo.saveFeaturedIds(playerId, achievementIds);
    return { achievementIds, featuredAchievements };
  });

  registerRewardRoutes(app, authenticate, deps.rewardRepo);

  app.post<{ Params: { id: string } }>('/api/players/me/achievements/:id/claim', {
    preHandler: authenticate,
  }, async (req, reply) => {
    const definition = achievements.find(({ id }) => id === req.params.id);
    if (!definition && req.params.id !== 'first-run-20k') {
      return reply.code(404).send({ error: 'Trophée introuvable.' });
    }
    const repo = deps.achievementRepo;
    if (!repo) return reply.code(503).send({ error: 'Accomplissements indisponibles.' });
    const playerId = req.user.sub;
    const existing = (await repo.listClaims(playerId)).get(req.params.id);
    if (existing) return { ...existing, newlyClaimed: false };
    if (!definition) return reply.code(404).send({ error: 'Trophée introuvable.' });
    const facts = await repo.readFacts(playerId);
    if (achievementProgress(definition, facts) < definition.target) {
      return reply.code(409).send({ code: 'ACHIEVEMENT_LOCKED', error: 'Trophée verrouillé.' });
    }
    return repo.claim(playerId, definition.id, definition.xpReward);
  });

  app.get('/api/players/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const player = await playerRepo.findById(id);
    // Compte banni ou suspendu : introuvable, exactement comme un compte inexistant.
    if (!player || activeAccountRestriction(player)) {
      return reply.status(404).send({ error: 'Player not found' });
    }
    return toPublicPlayer(player);
  });

  // Photo de profil : publique comme le reste du profil (affichée dans les listes d'amis).
  // Celle d'un compte banni ou suspendu est introuvable, comme sans photo (voir IAvatarRepository).
  app.get('/api/players/:id/avatar', async (req, reply) => {
    const { id } = req.params as { id: string };
    const avatar = await avatarService.find(id);
    if (!avatar) {
      return reply.header('Cache-Control', 'no-store').status(404).send({ error: 'Pas de photo de profil' });
    }
    // L'URL change pour une nouvelle photo ; une sanction, elle, ne change pas l'URL.
    return reply
      .header('Content-Type', avatar.mime)
      .header('Cache-Control', 'private, max-age=300')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'")
      .send(avatar.bytes);
  });

  app.put(
    '/api/players/me/avatar',
    {
      preHandler: authenticate,
      bodyLimit: 512 * 1024,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const parsed = avatarUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: firstIssue(parsed.error) });
      }
      try {
        const avatarUrl = await avatarService.upload(req.user.sub, parsed.data.image);
        return { avatarUrl };
      } catch (err) {
        if (err instanceof InvalidAvatarError) {
          return reply.status(400).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.delete('/api/players/me/avatar', { preHandler: authenticate }, async (req) => {
    await avatarService.remove(req.user.sub);
    return { avatarUrl: null };
  });

  // 3 bis. Amis (le joueur est toujours celui du jeton)
  app.get('/api/players', { preHandler: authenticate }, async (req, reply) => {
    const parsed = playerSearchSchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    const { q, limit } = parsed.data;
    return { players: await socialService.search(req.user.sub, q, limit) };
  });

  app.get('/api/friends', { preHandler: authenticate }, async (req) => {
    return { friends: await socialService.friends(req.user.sub) };
  });

  // Fil des sorties des joueurs que je suis, la plus récente en premier, sans tracé : la carte
  // reste au propriétaire (#120).
  app.get('/api/friends/activities', { preHandler: authenticate }, async (req, reply) => {
    const parsed = feedQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    return { activities: await socialService.friendsFeed(req.user.sub, parsed.data.limit) };
  });

  // Classement de la guilde : moi + les joueurs que je suis, sur la période envoyée par l'appli
  // (« semaine en cours » dépend du fuseau du téléphone).
  app.get('/api/friends/leaderboard', { preHandler: authenticate }, async (req, reply) => {
    const parsed = summaryQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    const entries = await socialService.leaderboard(
      req.user.sub,
      new Date(parsed.data.from),
      new Date(parsed.data.to),
    );
    return {
      leaderboard: entries.map(({ player, distanceMeters, activityCount, rank, isMe }) => ({
        ...player,
        distanceMeters,
        activityCount,
        rank,
        isMe,
      })),
    };
  });

  app.get('/api/friends/suggestions', { preHandler: authenticate }, async (req) => {
    const { suggestions, hasGpsActivity } = await socialService.suggestions(req.user.sub);
    return {
      hasGpsActivity,
      suggestions: suggestions.map(suggestionResponse),
    };
  });

  app.put('/api/friends/:id', { preHandler: authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      await socialService.follow(req.user.sub, id);
      return reply.status(204).send();
    } catch (err) {
      if (err instanceof CannotFollowSelfError) {
        return reply.status(400).send({ error: err.message });
      }
      if (err instanceof PlayerNotFoundError) {
        return reply.status(404).send({ error: err.message });
      }
      throw err;
    }
  });

  app.delete('/api/friends/:id', { preHandler: authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await socialService.unfollow(req.user.sub, id);
    return reply.status(204).send();
  });

  const privateMessageRepo = deps.privateMessageRepo ??
    (socialRepo instanceof InMemorySocialRepository ? new InMemoryPrivateMessageRepository(socialRepo) : null);
  if (!privateMessageRepo) throw new Error('privateMessageRepo requis avec un dépôt social persistant');
  registerFriendMessagesRoutes(
    app,
    authenticate,
    playerRepo,
    socialRepo,
    privateMessageRepo,
    moderationRepo,
    activityRepo,
    createInboxCursor(deps.jwtSecret),
    teamService,
    deps.achievementRepo,
    deps.rewardRepo,
  );

  // Blocages : le joueur bloqué et celui qui bloque deviennent introuvables l'un pour l'autre.
  const moderatedPlayer = z.object({ id: z.string().uuid() });
  const moderationError = (reply: FastifyReply, error: unknown) => {
    if (error instanceof CannotModerateSelfError) {
      return reply.status(400).send({ error: error.message });
    }
    if (error instanceof PlayerNotFoundError) {
      return reply.status(404).send({ error: 'Joueur introuvable.' });
    }
    if (error instanceof ReportMessageRequiredError) {
      return reply.status(400).send({ error: error.message });
    }
    throw error;
  };

  app.get('/api/players/me/blocked', { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { players: await moderationService.listBlocked(req.user.sub) };
  });

  app.post('/api/players/:id/block', { preHandler: authenticate }, async (req, reply) => {
    const params = moderatedPlayer.safeParse(req.params);
    if (!params.success) return reply.status(400).send({ error: 'Identifiant du joueur invalide.' });
    try {
      await moderationService.block(req.user.sub, params.data.id);
      return reply.status(204).send();
    } catch (error) {
      return moderationError(reply, error);
    }
  });

  app.delete('/api/players/:id/block', { preHandler: authenticate }, async (req, reply) => {
    const params = moderatedPlayer.safeParse(req.params);
    if (!params.success) return reply.status(400).send({ error: 'Identifiant du joueur invalide.' });
    await moderationService.unblock(req.user.sub, params.data.id);
    return reply.status(204).send();
  });

  const reportSchema = z.object({
    reason: z.enum(REPORT_REASONS),
    message: z.string().max(REPORT_MESSAGE_MAX_LENGTH).optional(),
  });
  app.post(
    '/api/players/:id/reports',
    { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const params = moderatedPlayer.safeParse(req.params);
      const body = reportSchema.safeParse(req.body);
      if (!params.success) return reply.status(400).send({ error: 'Identifiant du joueur invalide.' });
      if (!body.success) return reply.status(400).send({ error: 'Signalement invalide.' });
      try {
        await moderationService.report(
          req.user.sub,
          params.data.id,
          body.data.reason,
          body.data.message,
        );
        return reply.status(201).send({ reported: true });
      } catch (error) {
        return moderationError(reply, error);
      }
    },
  );
  registerStravaRoutes(app, authenticate, deps.strava);
  registerAdminRoutes(app, authenticate, deps.adminRepo, playerRepo, refreshRaids);
  registerRouteLibraryRoutes(app, authenticate, routeLibrary);
  registerTeamRoutes(app, authenticate, teamService);
  registerDuelRoutes(app, authenticate, duelService);

  // 3 ter. Notifications du joueur connecté (la plus récente en premier)
  app.get('/api/notifications', { preHandler: authenticate }, async (req, reply) => {
    const parsed = notificationsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    const { notifications, unreadCount } = await notificationService.inbox(
      req.user.sub,
      parsed.data.limit,
    );
    return {
      unreadCount,
      notifications: notifications.map((notification) => {
        if (notification.type !== 'follow') return notification;
        const { actor, ...follow } = notification;
        return {
          ...follow,
          actor: {
            id: actor.id,
            username: actor.username,
            level: actor.level,
            avatarUrl: actor.avatarUrl ?? null,
          },
        };
      }),
    };
  });

  app.put('/api/notifications/read-state', { preHandler: authenticate }, async (req, reply) => {
    const parsed = notificationReadStateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    const unreadCount = await notificationService.setRead(
      req.user.sub,
      parsed.data.ids,
      parsed.data.read,
    );
    return { unreadCount };
  });

  const questRepo = notifyingQuestRepository(
    deps.questRepo ?? new MemoryDailyQuestRepository((id, xp) => playerRepo.addExperience(id, xp)),
    notificationService,
  );

  // 4. Activity routes (toujours rattachées au joueur du jeton, jamais à un identifiant envoyé par le client)
  app.post(
    '/api/activities',
    { bodyLimit: 32 * 1024 * 1024, preHandler: authenticate },
    async (req, reply) => {
      const parseResult = createActivitySchema.safeParse(req.body);
      if (!parseResult.success) {
        return reply.status(400).send({
          code: 'ACTIVITY_REJECTED',
          error: 'Données de course invalides.',
          details: parseResult.error.format(),
        });
      }

      const body = parseResult.data;

      try {
        const { result, trophies } = await notificationService.withUnlockedTrophies(
          req.user.sub,
          () => activityService.recordActivity({
          playerId: req.user.sub,
          clientActivityId: body.clientActivityId,
          activityType: body.activityType,
          startedAt: new Date(body.startedAt),
          endedAt: new Date(body.endedAt),
          durationSeconds: body.durationSeconds,
          distanceMeters: body.distanceMeters,
          elevationGainMeters: body.elevationGainMeters,
          coordinates: body.coordinates,
          recording: body.recording,
          external: body.external,
          }),
        );

        await notificationService.trophiesUnlocked(req.user.sub, trophies);
        await confirmImportedSwim(questRepo, result.activity, Date.now());
        await recordRoute(result.activity);
        return reply.status(201).send({
          activityId: result.activity.id,
          xpEarned: result.xpEarned,
          newLevel: result.newLevel,
          previousLevel: result.previousLevel,
          levelUp: result.levelUp,
          totalExperience: result.totalExperience,
          distanceMeters: result.activity.distanceMeters,
          durationSeconds: result.activity.durationSeconds,
        });
      } catch (err: unknown) {
        if (err instanceof DuplicateActivityError) {
          if (body.activityType === 'swim' && body.external) {
            const existing = await activityRepo.findByExternalRef(req.user.sub, body.external);
            if (existing) await confirmImportedSwim(questRepo, existing, Date.now());
          }
          return reply.status(409).send({
            error: err.message,
            activityId: err.existingActivityId,
          });
        }
        if (err instanceof ActivityRejectedError) {
          return reply.status(400).send({ code: 'ACTIVITY_REJECTED', error: err.message });
        }
        req.log.error({ err }, 'Activity save failed');
        return reply.status(500).send({ error: 'Impossible d’enregistrer la course pour le moment.' });
      }
    },
  );

  const questPoint = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
  const questGoal = z.discriminatedUnion('type', [
    z.object({ type: z.literal('distance'), meters: z.number().int().positive().max(36_000) }),
    z.object({ type: z.literal('swim'), meters: z.number().int().positive() }),
    z.object({ type: z.literal('loop'), checkpoints: z.array(questPoint).min(2).max(32) }),
    z.object({ type: z.literal('poi'), checkpoints: z.tuple([questPoint]) }),
  ]);
  const startQuest = z.object({
    goal: questGoal, seconds: z.number().int().min(300).max(14_400),
    origin: questPoint.optional(),
    sport: z.enum(ACTIVITY_TYPES).optional(),
  }).refine(({ goal, sport }) => (goal.type === 'swim') === (sport === 'swim'));
  const finishQuest = z.discriminatedUnion('status', [
    z.object({ id: z.string().uuid(), status: z.literal('abandoned') }),
    z.object({ id: z.string().uuid(), status: z.literal('completed'), day: z.string().date().optional(), fixes: z.array(z.object({
      coords: questPoint, accuracy: z.number().finite().nonnegative(), timestamp: z.number().int().positive(),
    })).min(1).max(15_000) }),
  ]);

  const questOfferQuery = z.object({
    sport: z.enum(ACTIVITY_TYPES).default('run'),
  });
  app.get('/api/quests/offers', { preHandler: authenticate }, async (req, reply) => {
    const parsed = questOfferQuery.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: 'Sport invalide pour les défis du jour.' });
    const player = await playerRepo.findById(req.user.sub);
    if (!player) return reply.code(401).send({ error: 'Authentification requise' });
    const day = questDay(Date.now());
    return { day, offers: dailyQuestOffers(day, player.level, parsed.data.sport) };
  });

  app.get('/api/quests/today', { preHandler: authenticate }, async (req) => {
    const now = Date.now();
    const quest = await questRepo.get(req.user.sub, questDay(now));
    return { quest: quest?.status === 'active' && quest.expiresAt <= now ? null : quest };
  });

  app.post('/api/quests/today', { preHandler: authenticate }, async (req, reply) => {
    const parsed = startQuest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Objectif du défi invalide.' });
    if (parsed.data.goal.type === 'loop' && !hasSeparatedLoopCheckpoints(parsed.data.goal.checkpoints)) {
      return reply.code(422).send({ error: 'La boucle doit comporter une étape à plus de 100 m de l’arrivée.' });
    }
    const player = await playerRepo.findById(req.user.sub);
    if (!player) return reply.code(401).send({ error: 'Authentification requise' });
    const quest = newDailyQuest(parsed.data.goal, parsed.data.seconds, Date.now(), parsed.data.sport);
    const offer = dailyQuestOffers(quest.day, player.level, quest.sport ?? 'run')
      .find(candidate => candidate.type === quest.goal.type);
    if (!offer) return reply.code(400).send({ error: 'Ce défi n’est pas proposé pour ce sport.' });
    if ('meters' in quest.goal && quest.goal.meters !== offer.targetMeters) {
      return reply.code(422).send({ error: 'Objectif différent de l’offre du jour. Recharge les défis.' });
    }
    if ('checkpoints' in quest.goal && parsed.data.origin) {
      if (routedQuestMinimumDistance(parsed.data.origin, quest.goal.checkpoints) <
          offer.targetMeters * minimumCheckpointRatio) {
        return reply.code(422).send({ error: 'Le tracé ne correspond pas à l’objectif du défi.' });
      }
    }
    // Older clients do not send a departure point for routed quests.
    if (!('checkpoints' in quest.goal) || parsed.data.origin) quest.rewardXp = offer.rewardXp;
    if ('difficulty' in offer) {
      quest.difficulty = offer.difficulty;
      quest.difficultyLabel = offer.label;
    }
    if (!await questRepo.start(req.user.sub, quest)) {
      return reply.code(409).send({ error: 'Un défi est déjà en cours ou réussi aujourd’hui.' });
    }
    return reply.code(201).send({ quest });
  });

  app.put('/api/quests/today', { preHandler: authenticate, bodyLimit: 2_000_000 }, async (req, reply) => {
    const parsed = finishQuest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Résultat du défi invalide.' });
    const { id, status } = parsed.data;
    const now = Date.now();
    const day = parsed.data.status === 'completed' ? parsed.data.day ?? questDay(now) : questDay(now);
    const quest = await questRepo.get(req.user.sub, day, id);
    if (quest?.id !== id) return reply.code(404).send({ error: 'Défi introuvable.' });
    if (quest.status === status) return { quest };
    if (parsed.data.status === 'completed' && !verifiesQuest(quest, parsed.data.fixes, now)) {
      return reply.code(422).send({ error: 'Objectif GPS non validé dans le délai.' });
    }
    await questRepo.finish(req.user.sub, quest, status, now);
    const current = await questRepo.get(req.user.sub, quest.day);
    if (current?.id === id && current.status === status) return { quest: current };
    return reply.code(409).send({ error: 'Cette tentative n’est plus active.' });
  });

  app.get('/api/activities/me', { preHandler: authenticate }, async (req) => {
    const activities = await activityService.getPlayerActivities(req.user.sub);
    return { activities };
  });

  // Statistiques par période : les bornes viennent de l'appli, qui connaît le fuseau
  // horaire du joueur (« semaine en cours » = lundi 00:00 heure locale).
  app.get('/api/activities/me/summary', { preHandler: authenticate }, async (req, reply) => {
    const parsed = summaryQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    const activities = await activityService.getPlayerActivitySummaries(
      req.user.sub,
      new Date(parsed.data.from),
      new Date(parsed.data.to),
    );
    return { activities };
  });

  app.get('/api/activities/:id', { preHandler: authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const activity = await activityService.getActivityById(id);
    // Le tracé est une donnée personnelle : seul son propriétaire peut le lire.
    if (!activity || activity.playerId !== req.user.sub) {
      return reply.status(404).send({ error: 'Activity not found' });
    }
    return activity;
  });

  // Rayon à masquer aux amis autour du départ et de l'arrivée d'une sortie du joueur : enregistré,
  // mais pas encore appliqué, car les amis ne reçoivent aucune position (#120).
  app.put('/api/activities/:id/privacy', { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const params = activityParamsSchema.safeParse(req.params);
    if (!params.success) return reply.status(400).send({ error: 'Identifiant de sortie invalide.' });
    const body = activityPrivacySchema.safeParse(req.body);
    if (!body.success) {
      return reply.status(400).send({
        error: `Rayon de confidentialité invalide (${PRIVACY_RADII_METERS.join(', ')} m).`,
      });
    }

    const { privacyRadiusMeters } = body.data;
    // Le contrôle de propriété se fait dans l'écriture : une sortie d'un autre joueur reste introuvable.
    const updated = await activityService.updatePrivacyRadius(req.user.sub, params.data.id, privacyRadiusMeters);
    if (!updated) return reply.status(404).send({ error: 'Sortie introuvable.' });
    return { privacyRadiusMeters };
  });

  app.get('/api/activities/:id/gpx', { preHandler: authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const activity = await activityService.getActivityById(id);
    if (!activity || activity.playerId !== req.user.sub) {
      return reply.status(404).send({ error: 'Activity not found' });
    }

    const gpx = activityGpx(activity);
    if (gpx === null) {
      return reply.status(422).send({ error: 'Activity has no exportable GPS track' });
    }

    return reply
      .header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', 'attachment; filename="course.gpx"')
      .type('application/gpx+xml; charset=utf-8')
      .send(gpx);
  });

  app.route({
    method: ['GET', 'POST'],
    url: '/api/activities/:id/strava-export',
    preHandler: authenticate,
    handler: async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { id } = req.params as { id: string };
      const activity = await activityService.getActivityById(id);
      if (!activity || activity.playerId !== req.user.sub) {
        return reply.code(404).send({ error: 'Activity not found' });
      }
      if (!canExportActivityGpx(activity)) {
        return reply.code(422).send({ error: 'Activity has no exportable GPS track' });
      }
      if (!deps.stravaExports) return reply.code(503).send({ error: 'Strava indisponible.' });
      return req.method === 'POST'
        ? deps.stravaExports.request(activity)
        : deps.stravaExports.status(activity);
    },
  });

  // 5. Coach IA
  app.get('/api/coach/settings', { preHandler: authenticate }, async (req) => {
    return coachService.getSettings(req.user.sub);
  });

  app.put('/api/coach/settings', { preHandler: authenticate }, async (req, reply) => {
    const parsed = coachSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    try {
      return await coachService.updateSettings(req.user.sub, parsed.data);
    } catch (err) {
      if (err instanceof InvalidCoachGoalError) {
        return reply.status(400).send({ error: err.message });
      }
      throw err;
    }
  });

  app.get('/api/coach/weekly-report', { preHandler: authenticate }, async (req, reply) => {
    try {
      return await coachService.getWeeklyReport(req.user.sub);
    } catch (err: unknown) {
      if (err instanceof OllamaUnavailableError) {
        return reply.status(503).send({ error: err.message, serviceUnavailable: true });
      }
      const message =
        err instanceof Error ? err.message : 'Erreur de génération du rapport';
      return reply.status(500).send({ error: message });
    }
  });

  return app;
}

function defaultRouteLibraryRepo(
  deps: AppDependencies,
  activityRepo: IActivityRepository,
): RouteLibraryRepository {
  if (deps.routeLibraryRepo) return deps.routeLibraryRepo;
  if (activityRepo instanceof InMemoryActivityRepository) return new InMemoryRouteLibraryRepository();
  throw new Error('routeLibraryRepo requis quand les activités ne sont pas en mémoire');
}

function defaultTeamRepo(
  deps: AppDependencies,
  playerRepo: IPlayerRepository,
  activityRepo: IActivityRepository,
  socialRepo: ISocialRepository,
  moderationRepo: IModerationRepository,
): ITeamRepository {
  if (deps.teamRepo) return deps.teamRepo;
  if (
    playerRepo instanceof InMemoryPlayerRepository &&
    activityRepo instanceof InMemoryActivityRepository &&
    socialRepo instanceof InMemorySocialRepository
  ) {
    return new InMemoryTeamRepository(playerRepo, activityRepo, socialRepo, moderationRepo);
  }
  throw new Error('teamRepo requis quand les joueurs, les sorties ou les suivis ne sont pas en mémoire');
}

/** Duels en mémoire : ils partagent la file d'écriture et les appartenances des équipes en mémoire. */
function defaultDuelRepo(
  deps: AppDependencies,
  teamRepo: ITeamRepository,
  playerRepo: IPlayerRepository,
  activityRepo: IActivityRepository,
  moderationRepo: IModerationRepository,
  notificationRepo: INotificationRepository,
): IDuelRepository {
  if (deps.duelRepo) return deps.duelRepo;
  if (
    teamRepo instanceof InMemoryTeamRepository &&
    playerRepo instanceof InMemoryPlayerRepository &&
    activityRepo instanceof InMemoryActivityRepository
  ) {
    return new InMemoryDuelRepository(teamRepo, playerRepo, activityRepo, moderationRepo, notificationRepo);
  }
  throw new Error('duelRepo requis quand les équipes, les joueurs ou les sorties ne sont pas en mémoire');
}

function defaultSocialRepo(
  deps: AppDependencies,
  playerRepo: IPlayerRepository,
  activityRepo: IActivityRepository,
): ISocialRepository {
  if (deps.socialRepo) return deps.socialRepo;
  if (
    playerRepo instanceof InMemoryPlayerRepository &&
    activityRepo instanceof InMemoryActivityRepository
  ) {
    return new InMemorySocialRepository(playerRepo, activityRepo);
  }
  throw new Error('socialRepo requis quand les joueurs ou activités ne sont pas en mémoire');
}

function defaultModerationRepo(
  deps: AppDependencies,
  playerRepo: IPlayerRepository,
  socialRepo: ISocialRepository,
): IModerationRepository {
  if (deps.moderationRepo) return deps.moderationRepo;
  if (playerRepo instanceof InMemoryPlayerRepository && socialRepo instanceof InMemorySocialRepository) {
    return new InMemoryModerationRepository(playerRepo, socialRepo);
  }
  throw new Error('moderationRepo requis quand les joueurs ou le réseau ne sont pas en mémoire');
}

function defaultAvatarRepo(deps: AppDependencies, playerRepo: IPlayerRepository): IAvatarRepository {
  if (deps.avatarRepo) return deps.avatarRepo;
  if (playerRepo instanceof InMemoryPlayerRepository) {
    return new InMemoryAvatarRepository(playerRepo);
  }
  throw new Error('avatarRepo requis quand les joueurs ne sont pas en mémoire');
}

function defaultNotificationRepo(
  deps: AppDependencies,
  playerRepo: IPlayerRepository,
  socialRepo: ISocialRepository,
): INotificationRepository {
  if (deps.notificationRepo) return deps.notificationRepo;
  if (playerRepo instanceof InMemoryPlayerRepository && socialRepo instanceof InMemorySocialRepository) {
    return new InMemoryNotificationRepository(playerRepo, socialRepo);
  }
  throw new Error('notificationRepo requis quand les joueurs ou amis ne sont pas en mémoire');
}
