import 'dotenv/config';
import { PgAchievementRepository } from './infrastructure/repositories/postgres/pgAchievementRepo.js';
import { PgRewardRepository } from './infrastructure/repositories/postgres/pgRewardRepo.js';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { buildApp, type AppDependencies } from './infrastructure/http/app.js';
import { Auth0IdentityVerifier } from './infrastructure/auth/auth0IdentityVerifier.js';
import { GoogleNativeIdentityVerifier } from './infrastructure/auth/googleNativeIdentityVerifier.js';
import { PgAuthChallengeRepository } from './infrastructure/repositories/postgres/pgAuthChallengeRepo.js';
import { PgPasswordResetRepository } from './infrastructure/repositories/postgres/pgPasswordResetRepo.js';
import { PgPasskeyRepository } from './infrastructure/repositories/postgres/pgPasskeyRepo.js';
import { PgActivityRepository } from './infrastructure/repositories/postgres/pgActivityRepo.js';
import { PgPlayerRepository } from './infrastructure/repositories/postgres/pgPlayerRepo.js';
import { PgCoachRepository } from './infrastructure/repositories/postgres/pgCoachRepo.js';
import { PgSocialRepository } from './infrastructure/repositories/postgres/pgSocialRepo.js';
import { PgNotificationRepository } from './infrastructure/repositories/postgres/pgNotificationRepo.js';
import { PgAvatarRepository } from './infrastructure/repositories/postgres/pgAvatarRepo.js';
import { PgPrivateMessageRepository } from './infrastructure/repositories/postgres/pgPrivateMessageRepo.js';
import { PgModerationRepository } from './infrastructure/repositories/postgres/pgModerationRepo.js';
import { PgDailyQuestRepository } from './infrastructure/repositories/postgres/pgDailyQuestRepo.js';
import { PgLiveRaids } from './infrastructure/repositories/postgres/pgLiveRaids.js';
import { PgRaidQueue } from './infrastructure/repositories/postgres/pgRaidQueue.js';
import { PgRaidCycles } from './infrastructure/repositories/postgres/pgRaidCycles.js';
import { PgAdminRepository } from './infrastructure/repositories/postgres/pgAdminRepo.js';
import { PgStravaConnection } from './infrastructure/repositories/postgres/pgStravaConnection.js';
import { PgStravaExports } from './infrastructure/repositories/postgres/pgStravaExports.js';
import { PgRouteLibraryRepository } from './infrastructure/repositories/postgres/pgRouteLibraryRepo.js';
import { PgTeamRepository } from './infrastructure/repositories/postgres/pgTeamRepo.js';
import { PgDuelRepository } from './infrastructure/repositories/postgres/pgDuelRepo.js';
import { PgGroupChatRepository } from './infrastructure/repositories/postgres/pgGroupChatRepo.js';
import { settleDueDuels } from './core/services/duelService.js';
import { DUEL_SETTLE_INTERVAL_MS } from './core/services/duelRules.js';
import { RouteLibraryService } from './core/services/routeLibrary.js';
import { PgPushRepository } from './infrastructure/repositories/postgres/pgPushRepo.js';
import { firebasePushTransport } from './infrastructure/push/firebasePushTransport.js';
import { PgPrivacyRepository } from './infrastructure/repositories/postgres/pgPrivacyRepo.js';
import { privacyPilotMail } from './infrastructure/mail/privacyMail.js';
import { passwordResetMail } from './infrastructure/mail/passwordResetMail.js';
import { PgPrivacyErasure } from './infrastructure/repositories/postgres/pgPrivacyErasure.js';
import { connectErasureJournal, PgErasureJournal } from './infrastructure/repositories/postgres/pgErasureJournal.js';
import { tolerateIdleClientErrors } from './infrastructure/repositories/postgres/poolErrors.js';

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const HOST = process.env.HOST || '0.0.0.0';

function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET (32 caractères minimum) est obligatoire en production');
  }
  console.warn(
    '⚠️  JWT_SECRET absent : secret temporaire généré, les sessions seront perdues au redémarrage.',
  );
  return randomBytes(48).toString('base64url');
}

async function storage(): Promise<
  Pick<AppDependencies, 'achievementRepo' | 'rewardRepo' | 'adminRepo' | 'playerRepo' | 'activityRepo' | 'persistActivity' | 'coachRepo' | 'socialRepo' | 'notificationRepo' | 'avatarRepo' | 'questRepo' | 'raidRepo' | 'raidQueue' | 'subscribeRaidChanges' | 'privateMessageRepo' | 'moderationRepo' | 'routeLibraryRepo' | 'teamRepo' | 'duelRepo' | 'groupChatRepo' | 'strava'> & {
    pushRepo?: PgPushRepository;
    privacy?: AppDependencies['privacy'];
    privacyErasure?: PgPrivacyErasure;
    privacyRetentionDays?: number;
    authChallengeRepo?: PgAuthChallengeRepository;
    passwordResetRepo?: PgPasswordResetRepository;
    passkeys?: AppDependencies['passkeys'];
    stravaExports?: PgStravaExports;
    close?: () => Promise<void>;
  }
> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    if (process.env.NODE_ENV === 'production' || process.env.ALLOW_IN_MEMORY_STORAGE !== 'true') {
      throw new Error('DATABASE_URL est obligatoire (hors essais locaux avec ALLOW_IN_MEMORY_STORAGE=true)');
    }
    console.warn(
      '⚠️  DATABASE_URL absent : comptes et activités stockés en mémoire (perdus au redémarrage).',
    );
    return {};
  }
  const pool = tolerateIdleClientErrors(new pg.Pool({ connectionString: url }), 'base principale');
  await pool.query('SELECT 1'); // Échoue tôt si la base est injoignable.
  const privacyMail = privacyPilotMail(process.env);
  const journalPool = privacyMail
    ? connectErasureJournal(url, process.env.PRIVACY_ERASURE_JOURNAL_URL)
    : undefined;
  await journalPool?.query('SELECT player_id, request_id FROM privacy_erasure_journal LIMIT 0');
  const teamRepo = new PgTeamRepository(pool);
  const cycles = new PgRaidCycles(pool);
  await cycles.installDefaults();
  await cycles.reconcile();
  let reconciling: Promise<void> | undefined;
  const raidTimer = setInterval(() => {
    reconciling ??= cycles.reconcile()
      .catch((error: unknown) => console.error('Échec du renouvellement des raids', error))
      .finally(() => { reconciling = undefined; });
  }, 15_000);
  raidTimer.unref();
  // Duels (#150) : propositions et préparations échues annulées, duels synchronisés clos.
  // Au démarrage (rattrape un arrêt), puis par la minuterie, un passage à la fois.
  const duelRepo = new PgDuelRepository(pool);
  // Jamais fatal : un échec du rattrapage ne doit pas empêcher l'API de démarrer.
  await settleDueDuels(duelRepo, new Date()).catch((error: unknown) =>
    console.error('Échec du règlement des duels au démarrage', error),
  );
  let settlingDuels: Promise<void> | undefined;
  const duelTimer = setInterval(() => {
    settlingDuels ??= settleDueDuels(duelRepo, new Date())
      .then(() => undefined)
      .catch((error: unknown) => console.error('Échec du règlement des duels', error))
      .finally(() => { settlingDuels = undefined; });
  }, DUEL_SETTLE_INTERVAL_MS);
  duelTimer.unref();
  console.log('🗄️  PostgreSQL connecté');
  const activityRepo = new PgActivityRepository(pool);
  const { STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_CALLBACK_URL, STRAVA_RETURN_URL, STRAVA_TOKEN_KEY } = process.env;
  const strava = STRAVA_CLIENT_ID && STRAVA_CLIENT_SECRET && STRAVA_CALLBACK_URL &&
    STRAVA_RETURN_URL && STRAVA_TOKEN_KEY && /^[\da-f]{64}$/i.test(STRAVA_TOKEN_KEY)
    ? new PgStravaConnection(pool, {
        clientId: STRAVA_CLIENT_ID,
        clientSecret: STRAVA_CLIENT_SECRET,
        callbackUrl: new URL(STRAVA_CALLBACK_URL).href,
        returnUrl: new URL(STRAVA_RETURN_URL).href,
        key: Buffer.from(STRAVA_TOKEN_KEY, 'hex'),
      })
    : undefined;
  return {
    pushRepo: process.env.FCM_PROJECT_ID ? new PgPushRepository(pool) : undefined,
    privacy: privacyMail ? { ...privacyMail, repository: new PgPrivacyRepository(pool) } : undefined,
    privacyErasure: privacyMail && journalPool
      ? new PgPrivacyErasure(pool, teamRepo, new PgErasureJournal(journalPool), privacyMail.sendReceipt)
      : undefined,
    privacyRetentionDays: privacyMail?.retentionDays,
    strava,
    stravaExports: strava ? new PgStravaExports(pool, activityRepo, strava) : undefined,
    playerRepo: new PgPlayerRepository(pool),
    authChallengeRepo: new PgAuthChallengeRepository(pool),
    passwordResetRepo: new PgPasswordResetRepository(pool),
    passkeys: passkeyConfig(pool),
    activityRepo,
    persistActivity: activityRepo.createWithExperience,
    coachRepo: new PgCoachRepository(pool),
    socialRepo: new PgSocialRepository(pool),
    notificationRepo: new PgNotificationRepository(pool),
    avatarRepo: new PgAvatarRepository(pool),
    privateMessageRepo: new PgPrivateMessageRepository(pool),
    moderationRepo: new PgModerationRepository(pool),
    questRepo: new PgDailyQuestRepository(pool),
    achievementRepo: new PgAchievementRepository(pool),
    rewardRepo: new PgRewardRepository(pool),
    adminRepo: new PgAdminRepository(pool),
    routeLibraryRepo: new PgRouteLibraryRepository(pool),
    teamRepo,
    duelRepo,
    groupChatRepo: new PgGroupChatRepository(pool),
    raidRepo: new PgLiveRaids(pool),
    ...(process.env.RAID_WORKER_ENABLED === 'true' ? {
      raidQueue: new PgRaidQueue(pool),
      subscribeRaidChanges: (refresh: () => void) => {
        let closed = false;
        let listener: pg.PoolClient | undefined;
        let retry: ReturnType<typeof setTimeout> | undefined;
        const connect = async () => {
          try {
            const client = await pool.connect();
            if (closed) { client.release(); return; }
            listener = client;
            client.once('error', (error) => {
              if (listener !== client) return;
              listener = undefined;
              client.release(error);
              if (!closed) retry = setTimeout(() => { retry = undefined; void connect(); }, 1000);
            });
            client.on('notification', ({ channel }) => { if (channel === 'raid_changed') refresh(); });
            await client.query('LISTEN raid_changed');
          } catch (error) {
            if (listener) {
              listener.release(error instanceof Error ? error : true);
              listener = undefined;
            }
            if (!closed && !retry) retry = setTimeout(() => { retry = undefined; void connect(); }, 1000);
          }
        };
        void connect();
        return () => {
          closed = true;
          if (retry) clearTimeout(retry);
          listener?.release(true);
          listener = undefined;
        };
      },
    } : {}),
    close: async () => {
      clearInterval(raidTimer);
      clearInterval(duelTimer);
      await reconciling;
      await settlingDuels;
      await pool.end();
      await journalPool?.end();
    },
  };
}

function passkeyConfig(pool: pg.Pool): AppDependencies['passkeys'] {
  const rpID = process.env.PASSKEY_RP_ID?.trim();
  const rawOrigins = process.env.PASSKEY_ANDROID_ORIGINS?.trim();
  if (!rpID && !rawOrigins) return undefined;
  const origins = rawOrigins?.split(',').map((origin) => origin.trim()) ?? [];
  if (!rpID || !/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/i.test(rpID) || !origins.length ||
    origins.some((origin) => !/^android:apk-key-hash:[A-Za-z0-9_-]{43}$/.test(origin))) {
    throw new Error('Domaine ou origines Android des clés d’accès invalides.');
  }
  return { repository: new PgPasskeyRepository(pool), rpID, origins };
}

function googleVerifier(): Auth0IdentityVerifier | null {
  const domain = process.env.AUTH0_DOMAIN;
  const clientId = process.env.AUTH0_CLIENT_ID;
  if (!domain || !clientId) {
    console.warn('ℹ️  AUTH0_DOMAIN / AUTH0_CLIENT_ID absents : connexion Google désactivée.');
    return null;
  }
  return new Auth0IdentityVerifier({ domain, clientId });
}

async function main() {
  const resetMailer = passwordResetMail(process.env);
  const { close, privacyErasure, privacyRetentionDays, passwordResetRepo, ...repos } = await storage();
  const app = await buildApp({
    jwtSecret: jwtSecret(),
    googleVerifier: googleVerifier(),
    nativeGoogleVerifier:
      process.env.GOOGLE_NATIVE_AUTH0_SUB_CONFIRMED === 'true' && process.env.GOOGLE_NATIVE_CLIENT_ID
        ? new GoogleNativeIdentityVerifier(process.env.GOOGLE_NATIVE_CLIENT_ID)
        : undefined,
    corsOrigins: process.env.CORS_ORIGINS?.split(',').map((o) => o.trim()).filter(Boolean),
    trustProxy: process.env.TRUST_PROXY === 'true',
    // Sans PostgreSQL, les liens restent en mémoire comme les comptes.
    passwordReset: resetMailer ? { mailer: resetMailer, repository: passwordResetRepo } : undefined,
    ...repos,
  });
  if (close) app.addHook('onClose', close);
  if (privacyErasure) {
    let erasing: Promise<void> | undefined;
    const advance = () => {
      erasing ??= privacyErasure.tick()
        .catch(() => { app.log.error('Échec du traitement d’une suppression de compte'); })
        .finally(() => { erasing = undefined; });
    };
    const timer = setInterval(advance, 5_000);
    timer.unref();
    advance();
    app.addHook('preClose', async () => {
      clearInterval(timer);
      await erasing;
    });
  }
  if (repos.privacy?.repository instanceof PgPrivacyRepository && privacyRetentionDays !== undefined) {
    const repository = repos.privacy.repository;
    let purging: Promise<void> | undefined;
    const purge = () => {
      purging ??= repository.purgeExpiredData(privacyRetentionDays)
        .catch(() => { app.log.error('Échec de la purge des exports RGPD expirés'); })
        .finally(() => { purging = undefined; });
    };
    const timer = setInterval(purge, 60_000);
    timer.unref();
    purge();
    app.addHook('preClose', async () => {
      clearInterval(timer);
      await purging;
    });
  }
  if (repos.pushRepo && process.env.FCM_PROJECT_ID) {
    const push = repos.pushRepo;
    const transport = firebasePushTransport(process.env.FCM_PROJECT_ID);
    let delivery: Promise<void> | undefined;
    let scheduling: Promise<void> | undefined;
    const schedule = () => {
      scheduling ??= push.scheduleQuests()
        .catch(() => { app.log.error('Échec de la planification des défis Android'); })
        .finally(() => { scheduling = undefined; });
    };
    const questTimer = setInterval(schedule, 300_000);
    const deliveryTimer = setInterval(() => {
      delivery ??= push.dispatch(transport)
        .catch(() => { app.log.error('Échec du traitement des notifications Android'); })
        .finally(() => { delivery = undefined; });
    }, 3_000);
    questTimer.unref();
    deliveryTimer.unref();
    schedule();
    app.addHook('preClose', async () => {
      clearInterval(questTimer);
      clearInterval(deliveryTimer);
      await Promise.all([delivery, scheduling]);
    });
  }
  if (repos.stravaExports) {
    const exports = repos.stravaExports;
    let running: Promise<void> | undefined;
    const timer = setInterval(() => {
      if (running) return;
      running = exports.tick()
        .catch(() => { app.log.error('Échec du traitement des exports Strava'); })
        .finally(() => { running = undefined; });
    }, 1000);
    timer.unref();
    app.addHook('preClose', async () => {
      clearInterval(timer);
      await running;
    });
  }

  let backfill: Promise<void> | undefined;
  app.addHook('preClose', async () => {
    await backfill;
  });

  try {
    const address = await app.listen({ port: PORT, host: HOST });
    console.log(`🚀 Velocity API REST running on ${address}`);
    console.log(`📋 Healthcheck: ${address}/health`);
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }

  // Complète les parcours d'une API antérieure à #120 et calcule le tracé public de ceux qui
  // n'en ont pas ou dont l'auteur a changé de rayon sans recalcul, puis rattache aux parcours les sorties enregistrées avant
  // la bibliothèque, ou manquées. Les tracés d'abord : un parcours sans tracé public est caché.
  if (repos.routeLibraryRepo) {
    const library = new RouteLibraryService(repos.routeLibraryRepo);
    backfill = library
      .refreshPublicTraces()
      .then(({ refreshed, failures }) => {
        if (refreshed > 0) console.log(`🗺️  Bibliothèque de parcours : ${refreshed} tracés publics calculés`);
        for (const { routeId, error } of failures) {
          console.error(`Tracé public du parcours ${routeId} non calculé`, error);
        }
      })
      .catch((error: unknown) => console.error('Échec du calcul des tracés publics des parcours', error))
      .then(() => library.backfill())
      .then(({ processed, failed }) => {
        if (processed > 0) console.log(`🗺️  Bibliothèque de parcours : ${processed} sorties rattachées`);
        if (failed > 0) console.error(`Bibliothèque de parcours : ${failed} sorties non rattachées`);
      })
      .catch((error: unknown) => console.error('Échec du rattachement des sorties aux parcours', error));
  }
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
