import fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AuthChallenges, type AuthChallengeRepository } from '../../core/services/authChallenges.js';
import type { NativeGoogleVerifier } from '../auth/googleNativeIdentityVerifier.js';
import type { PgPasskeyRepository } from '../repositories/postgres/pgPasskeyRepo.js';
import { registerPasskeyRoutes } from './passkeyRoutes.js';
import type { AchievementRepository } from '../../core/ports/achievementRepository.js';
import type { RewardRepository } from '../../core/ports/rewardRepository.js';
import { registerRewardRoutes } from './rewardRoutes.js';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { AntiCheatService } from '../../core/services/antiCheatService.js';
import type { StravaExports } from '../../core/ports/stravaExports.js';
import { ActivityService } from '../../core/services/activityService.js';
import { AuthService, type IGoogleIdentityVerifier } from '../../core/services/authService.js';
import { type Player, activeAccountRestriction, toPlayerProfile } from '../../core/entities/player.js';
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
import { registerGroupChatRoutes } from './groupChatRoutes.js';
import { GroupChatService } from '../../core/services/groupChatService.js';
import type { IGroupChatRepository } from '../../core/ports/groupChatRepository.js';
import { InMemoryGroupChatRepository } from '../repositories/inMemory/inMemoryGroupChatRepo.js';
import type { IMessageEventBus } from '../../core/ports/messageEvents.js';
import { MessageSignals } from '../../core/services/messageSignals.js';
import { InMemoryMessageEventBus } from '../events/inMemoryMessageEventBus.js';
import { registerMessageEventsRoutes, type MessageStreamLimits } from './messageEventsRoutes.js';
import { RouteLibraryService } from '../../core/services/routeLibrary.js';
import type { RouteActivity, RouteLibraryRepository } from '../../core/ports/routeLibraryRepository.js';
import { InMemoryRouteLibraryRepository } from '../repositories/inMemory/inMemoryRouteLibraryRepo.js';
import type { AdminRepository, IActivityRejectionLogger } from '../../core/ports/adminRepository.js';
import type { IModerationRepository } from '../../core/ports/moderationRepository.js';
import { ModerationService } from '../../core/services/moderationService.js';
import { InMemoryModerationRepository } from '../repositories/inMemory/inMemoryModerationRepo.js';
import { registerStravaRoutes, type StravaConnection } from './stravaRoutes.js';
import type { IAvatarRepository } from '../../core/ports/avatarRepository.js';
import { AvatarService } from '../../core/services/avatarService.js';
import type { INotificationRepository } from '../../core/ports/notificationRepository.js';
import { NotificationService, notifyingQuestRepository } from '../../core/services/notificationService.js';
import { InMemoryEventPublisher } from '../events/inMemoryEventPublisher.js';
import { InMemoryCoachRepository } from '../repositories/inMemory/inMemoryCoachRepo.js';
import { CoachService } from '../../core/services/coachService.js';
import { OllamaClient, type IOllamaClient } from '../../core/services/ollamaClient.js';
import { SocialService } from '../../core/services/socialService.js';
import type { ISocialRepository } from '../../core/ports/socialRepository.js';
import type { IActivityRepository, PersistActivity } from '../../core/ports/activityRepository.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';
import type {
  PasswordResetMailer,
  PasswordResetRepository,
} from '../../core/ports/passwordResetRepository.js';
import { PasswordResetService } from '../../core/services/passwordReset.js';
import { InMemoryPasswordResetRepository } from '../repositories/inMemory/inMemoryPasswordResetRepo.js';
import type { IEventPublisher } from '../../core/ports/eventPublisher.js';
import type { ICoachRepository } from '../../core/ports/coachRepository.js';
import { MemoryDailyQuestRepository, type DailyQuestRepository } from '../../core/services/dailyQuest.js';
import { registerSystemRoutes } from './systemRoutes.js';
import { registerAuthRoutes } from './authRoutes.js';
import { registerRaidRoutes } from './raidRoutes.js';
import { registerPlayerRoutes } from './playerRoutes.js';
import { registerAchievementRoutes } from './achievementRoutes.js';
import { registerSocialRoutes } from './socialRoutes.js';
import { registerModerationRoutes } from './moderationRoutes.js';
import { registerNotificationRoutes } from './notificationRoutes.js';
import { registerActivityRoutes } from './activityRoutes.js';
import { registerQuestRoutes } from './questRoutes.js';
import { registerCoachRoutes } from './coachRoutes.js';

export { MIN_PASSWORD_LENGTH } from './authRoutes.js';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    // `sv` : version des sessions du compte, absente des jetons émis avant son ajout (0).
    payload: { sub: string; authenticatedAt?: number | null; sv?: number };
    user: { sub: string; authenticatedAt?: number | null; sv?: number };
  }
}

export interface AppDependencies {
  privacy?: PrivacyOptions;
  /**
   * Mot de passe oublié ; absent : routes en 503. Le dépôt par défaut n'existe qu'avec le
   * dépôt de joueurs en mémoire.
   */
  passwordReset?: { mailer: PasswordResetMailer; repository?: PasswordResetRepository };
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
  /** Discussions de groupe ; obligatoire avec des joueurs ou des suivis autres qu'en mémoire. */
  groupChatRepo?: IGroupChatRepository;
  /**
   * Bus des signaux de la messagerie en temps réel (`GET /api/messages/events`) ; un bus en
   * mémoire propre à l'application par défaut (une seule instance de l'API écrit les messages).
   */
  messageEventBus?: IMessageEventBus;
  /** Flux de messagerie ouverts au plus, par joueur et au total ; 3 et 512 par défaut. Pour les tests. */
  messageStreamLimits?: MessageStreamLimits;
  /**
   * Horloge des équipes et des duels (semaine UTC, heure des écritures, échéances et statut
   * présenté des duels) ; `new Date()` par défaut. Pour les tests.
   */
  teamClock?: () => Date;
  /**
   * Horloge des modifications et suppressions de messages (délai de 15 minutes), 1 à 1 et
   * groupes ; `new Date()` par défaut. Pour les tests.
   */
  messageClock?: () => Date;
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
  const passwordReset = passwordResetService(playerRepo, deps.passwordReset);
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
  const groupChatRepo = defaultGroupChatRepo(deps, playerRepo, socialRepo, moderationRepo);
  const groupChatService = new GroupChatService(groupChatRepo, moderationRepo, { now: deps.messageClock });
  const messageEventBus = deps.messageEventBus ?? new InMemoryMessageEventBus();
  const messageSignals = new MessageSignals(messageEventBus, groupChatRepo, playerRepo);
  const notificationService = new NotificationService(notificationRepo, deps.achievementRepo);
  const avatarService = new AvatarService(defaultAvatarRepo(deps, playerRepo));
  const routeLibrary = new RouteLibraryService(defaultRouteLibraryRepo(deps, activityRepo, playerRepo));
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
  /**
   * Recalcule le tracé public des parcours créés par le joueur après un changement de rayon.
   * Un échec ne refuse pas le réglage, déjà enregistré : le prochain démarrage de l'API
   * reprend les parcours dont le rayon ne suit plus celui de leur auteur (index.ts).
   */
  const refreshFounderRoutes = async (playerId: string) => {
    try {
      const { failures } = await routeLibrary.refreshPublicTraces(playerId);
      for (const { routeId, error } of failures) {
        console.error(`Tracé public du parcours ${routeId} non recalculé`, error);
      }
    } catch (error) {
      console.error('Recalcul des tracés publics de la bibliothèque impossible', error);
    }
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
      // Mot de passe réinitialisé depuis l'ouverture de la session : elle est fermée.
      if ((req.user.sv ?? 0) !== (player.sessionVersion ?? 0)) {
        return reply.status(401).send({ error: 'Session expirée, reconnecte-toi.' });
      }
      const restriction = activeAccountRestriction(player);
      if (restriction) {
        return reply.status(403).send(restriction);
      }
    }
  };

  const sessionFor = (player: Player, authenticatedAt: number | null = Math.floor(Date.now() / 1000)) => ({
    token: app.jwt.sign({ sub: player.id, authenticatedAt, sv: player.sessionVersion ?? 0 }),
    player: toPlayerProfile(player),
  });
  const authRateLimitPerMinute = deps.authRateLimitPerMinute ?? 10;
  if (deps.pushRepo) registerPushRoutes(app, authenticate, deps.pushRepo);
  registerPrivacyRoutes(app, authenticate, playerRepo, deps.privacy);
  const { refreshRaids } = registerRaidRoutes(app, authenticate, deps);
  registerSystemRoutes(app);

  registerAuthRoutes(app, authenticate, {
    authService,
    playerRepo,
    sessionFor,
    googleVerifier,
    nativeGoogleVerifier: deps.nativeGoogleVerifier,
    authChallengeRepo: deps.authChallengeRepo,
    passwordReset,
    rateLimitPerMinute: authRateLimitPerMinute,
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
      googleLoginAvailable: Boolean(googleVerifier || deps.nativeGoogleVerifier),
      rateLimit: authRateLimitPerMinute,
    });
  }

  registerPlayerRoutes(app, authenticate, playerRepo, teamRepo, avatarService, refreshFounderRoutes);
  registerAchievementRoutes(app, authenticate, playerRepo, deps.achievementRepo);
  registerRewardRoutes(app, authenticate, deps.rewardRepo);
  registerSocialRoutes(app, authenticate, socialService);

  const privateMessageRepo = deps.privateMessageRepo ??
    (socialRepo instanceof InMemorySocialRepository ? new InMemoryPrivateMessageRepository(socialRepo, playerRepo) : null);
  if (!privateMessageRepo) throw new Error('privateMessageRepo requis avec un dépôt social persistant');
  // Amis réciproques (GET /api/friends/mutual) et discussions de groupe entre eux.
  registerGroupChatRoutes(app, authenticate, groupChatService, messageSignals);
  registerMessageEventsRoutes(app, authenticate, messageEventBus, deps.messageStreamLimits);
  registerFriendMessagesRoutes(
    app,
    authenticate,
    playerRepo,
    socialRepo,
    privateMessageRepo,
    // groupUnreadCount de GET /api/messages/unread-count.
    groupChatService,
    moderationRepo,
    activityRepo,
    createInboxCursor(deps.jwtSecret),
    teamService,
    messageSignals,
    deps.achievementRepo,
    deps.rewardRepo,
    deps.messageClock,
  );

  registerModerationRoutes(app, authenticate, moderationService);
  registerStravaRoutes(app, authenticate, deps.strava);
  registerAdminRoutes(app, authenticate, deps.adminRepo, playerRepo, refreshRaids);
  registerRouteLibraryRoutes(app, authenticate, { routeLibrary, activities: activityRepo, players: playerRepo });
  registerTeamRoutes(app, authenticate, teamService);
  registerDuelRoutes(app, authenticate, duelService);
  registerNotificationRoutes(app, authenticate, notificationService);

  const questRepo = notifyingQuestRepository(
    deps.questRepo ?? new MemoryDailyQuestRepository((id, xp) => playerRepo.addExperience(id, xp)),
    notificationService,
  );

  registerActivityRoutes(app, authenticate, {
    activityService,
    activityRepo,
    players: playerRepo,
    notificationService,
    questRepo,
    recordRoute,
    routePublication: (activity) => routeLibrary.publicationOf(activity),
    stravaExports: deps.stravaExports,
  });
  registerQuestRoutes(app, authenticate, playerRepo, questRepo);
  registerCoachRoutes(app, authenticate, coachService);

  return app;
}

function passwordResetService(
  playerRepo: IPlayerRepository,
  options: AppDependencies['passwordReset'],
): PasswordResetService | undefined {
  if (!options) return undefined;
  if (options.repository) return new PasswordResetService(playerRepo, options.repository, options.mailer);
  if (!(playerRepo instanceof InMemoryPlayerRepository)) {
    throw new Error('passwordReset.repository requis quand les joueurs ne sont pas en mémoire');
  }
  return new PasswordResetService(
    playerRepo,
    new InMemoryPasswordResetRepository(playerRepo),
    options.mailer,
  );
}

function defaultRouteLibraryRepo(
  deps: AppDependencies,
  activityRepo: IActivityRepository,
  playerRepo: IPlayerRepository,
): RouteLibraryRepository {
  if (deps.routeLibraryRepo) return deps.routeLibraryRepo;
  if (activityRepo instanceof InMemoryActivityRepository) return new InMemoryRouteLibraryRepository(playerRepo);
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

/**
 * Discussions de groupe en mémoire : elles lisent les joueurs et les suivis en mémoire, et les
 * blocages pour les destinataires des signaux en temps réel.
 */
function defaultGroupChatRepo(
  deps: AppDependencies,
  playerRepo: IPlayerRepository,
  socialRepo: ISocialRepository,
  moderationRepo: IModerationRepository,
): IGroupChatRepository {
  if (deps.groupChatRepo) return deps.groupChatRepo;
  if (playerRepo instanceof InMemoryPlayerRepository && socialRepo instanceof InMemorySocialRepository) {
    return new InMemoryGroupChatRepository(playerRepo, socialRepo, moderationRepo);
  }
  throw new Error('groupChatRepo requis quand les joueurs ou les suivis ne sont pas en mémoire');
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
