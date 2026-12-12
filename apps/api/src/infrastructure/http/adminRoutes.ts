import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import {
  ACCOUNT_STATUSES,
  ADMIN_RANGES,
  RAID_STATUSES,
  REPORT_STATUSES,
  type AdminRepository,
} from '../../core/ports/adminRepository.js';
import { REPORT_REASONS } from '../../core/ports/moderationRepository.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';
import { buildSuspectSignals, suspectThresholdsSummary } from '../../core/services/adminSuspectRules.js';
import {
  InvalidRaidBossImageError,
  decodeRaidBossImage,
  raidBossImagePath,
} from '../../core/services/raidBossImage.js';

const overviewQuerySchema = z.object({
  range: z.enum(ADMIN_RANGES).default('30d'),
});

const reportsQuerySchema = z.object({
  status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(REPORT_STATUSES).optional()),
  reason: z.preprocess((v) => (v === '' ? undefined : v), z.enum(REPORT_REASONS).optional()),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const reportParamsSchema = z.object({
  id: z.string().uuid('Identifiant de signalement invalide.'),
});

const updateReportBodySchema = z.object({
  status: z.enum(REPORT_STATUSES),
  note: z.string().trim().max(500, 'Note trop longue (500 caractères maximum).').optional(),
});

const accountsQuerySchema = z.object({
  q: z.string().trim().max(80, 'Recherche trop longue (80 caractères maximum).').optional(),
  status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(ACCOUNT_STATUSES).optional()),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const accountParamsSchema = z.object({
  id: z.string().uuid('Identifiant de compte invalide.'),
});

const moderationReasonSchema = z
  .string({ error: 'Le motif de modération est obligatoire.' })
  .trim()
  .min(3, 'Le motif doit contenir au moins 3 caractères.')
  .max(1000, 'Le motif ne peut pas dépasser 1000 caractères.');

const accountModerationBodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('warn'),
    reason: moderationReasonSchema,
  }),
  z.object({
    action: z.literal('suspend'),
    reason: moderationReasonSchema,
    durationHours: z.coerce
      .number()
      .int('Durée invalide.')
      .min(1, 'Durée minimale : 1 heure.')
      .max(8760, 'Durée maximale : 365 jours (8760 heures).'),
  }),
  z.object({
    action: z.literal('ban'),
    reason: moderationReasonSchema,
  }),
  z.object({
    action: z.literal('reactivate'),
    reason: z.string().trim().max(1000, 'Note trop longue (1000 caractères max).').optional(),
  }),
]);

const listLimitQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const raidParamsSchema = z.object({
  id: z.string().uuid('Identifiant de défi collectif invalide.'),
});

const routeParamsSchema = z.object({
  id: z.string().uuid('Identifiant de parcours invalide.'),
});

const createRaidBodySchema = z
  .object({
    name: z.string().trim().min(2, 'Nom trop court (2 caractères minimum).').max(120, 'Nom trop long (120 caractères max).'),
    maxHealth: z.coerce.number().int().min(100, 'Objectif minimum : 100 points.').max(100_000_000, 'Objectif trop élevé.'),
    latitude: z.coerce.number().finite().min(-90).max(90),
    longitude: z.coerce.number().finite().min(-180).max(180),
    radiusMeters: z.coerce.number().int().min(100, 'Rayon minimum : 100 m.').max(250_000, 'Rayon maximum : 250 km.'),
    elevationMultiplier: z.coerce.number().finite().min(0).max(10).default(1.5),
    runWeight: z.coerce.number().finite().min(0.1).max(10).default(1),
    bikeWeight: z.coerce.number().finite().min(0.1).max(10).default(1),
    swimWeight: z.coerce.number().finite().min(0.1).max(10).default(1),
    opensAt: z.string().datetime({ offset: true }).optional(),
    expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
    bossImage: z.string().max(1_500_000, 'Image trop lourde (1 Mo maximum).').optional(),
  })
  .refine(
    (data) => {
      if (!data.expiresAt) return true;
      const openMs = data.opensAt ? Date.parse(data.opensAt) : Date.now();
      return Date.parse(data.expiresAt) > openMs;
    },
    { message: "La date d'expiration doit être postérieure à l'ouverture." },
  );

const updateRaidBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    maxHealth: z.coerce.number().int().min(100).max(100_000_000).optional(),
    currentHealth: z.coerce.number().int().min(0).max(100_000_000).optional(),
    latitude: z.coerce.number().finite().min(-90).max(90).optional(),
    longitude: z.coerce.number().finite().min(-180).max(180).optional(),
    radiusMeters: z.coerce.number().int().min(100).max(250_000).optional(),
    elevationMultiplier: z.coerce.number().finite().min(0).max(10).optional(),
    runWeight: z.coerce.number().finite().min(0.1).max(10).optional(),
    bikeWeight: z.coerce.number().finite().min(0.1).max(10).optional(),
    swimWeight: z.coerce.number().finite().min(0.1).max(10).optional(),
    opensAt: z.string().datetime({ offset: true }).optional(),
    expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
    status: z.enum(RAID_STATUSES).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Au moins un champ du défi collectif doit être fourni.',
  })
  .refine(
    (data) =>
      data.maxHealth === undefined ||
      data.currentHealth === undefined ||
      data.currentHealth <= data.maxHealth,
    { message: 'Les points restants ne peuvent pas dépasser l’objectif.' },
  )
  .refine(
    (data) =>
      !data.opensAt ||
      !data.expiresAt ||
      Date.parse(data.expiresAt) > Date.parse(data.opensAt),
    { message: "La date d'expiration doit être postérieure à l'ouverture." },
  );

const raidImageUploadSchema = z.object({
  image: z
    .string({ error: "L'image est obligatoire." })
    .max(1_500_000, 'Image trop lourde (1 Mo maximum).'),
});

export function registerAdminRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  adminRepo: AdminRepository | undefined,
  playerRepo: IPlayerRepository,
  onRaidChanged?: () => void,
): void {
  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    if (!adminRepo) {
      return reply.code(503).send({ error: 'Administration indisponible.' });
    }
    const ok = await adminRepo.isAdmin(req.user.sub);
    if (!ok) {
      return reply.code(403).send({ error: 'Accès administrateur requis.' });
    }
  };

  const guard = [authenticate, requireAdmin];

  app.get('/api/admin/me', { preHandler: guard }, async (req, reply) => {
    const player = await playerRepo.findById(req.user.sub);
    if (!player) {
      return reply.code(401).send({ error: 'Authentification requise' });
    }
    return {
      id: player.id,
      username: player.username,
      email: player.email,
      role: 'admin' as const,
    };
  });

  app.get('/api/admin/stats/overview', { preHandler: guard }, async (req, reply) => {
    const parsed = overviewQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Paramètre range invalide (7d, 30d ou 90d).' });
    }
    return adminRepo!.getOverviewStats(parsed.data.range);
  });

  app.get('/api/admin/stats/rpg', { preHandler: guard }, async () => {
    return adminRepo!.getRpgStats();
  });

  app.get('/api/admin/stats/health', { preHandler: guard }, async () => {
    return adminRepo!.getHealthStats();
  });

  app.get('/api/admin/reports', { preHandler: guard }, async (req, reply) => {
    const parsed = reportsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Filtres de signalements invalides.' });
    }
    const reports = await adminRepo!.listReports(parsed.data);
    return { reports };
  });

  app.patch('/api/admin/reports/:id', { preHandler: guard }, async (req, reply) => {
    const params = reportParamsSchema.safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({ error: 'Identifiant de signalement invalide.' });
    }
    const body = updateReportBodySchema.safeParse(req.body);
    if (!body.success) {
      return reply.code(400).send({ error: 'Statut ou note de modération invalide.' });
    }
    const updated = await adminRepo!.updateReportStatus(
      params.data.id,
      body.data.status,
      req.user.sub,
      body.data.note || undefined,
    );
    if (!updated) {
      return reply.code(404).send({ error: 'Signalement introuvable.' });
    }
    return { updated: true, id: params.data.id, status: body.data.status };
  });

  app.get('/api/admin/accounts', { preHandler: guard }, async (req, reply) => {
    const parsed = accountsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Filtres de comptes invalides.' });
    }
    const accounts = await adminRepo!.listAccounts(parsed.data);
    return { accounts };
  });

  app.post('/api/admin/accounts/:id/moderation', { preHandler: guard }, async (req, reply) => {
    const params = accountParamsSchema.safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({ error: 'Identifiant de compte invalide.' });
    }
    const parsed = accountModerationBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Action de modération invalide.',
      });
    }
    const result = await adminRepo!.moderateAccount(params.data.id, parsed.data, req.user.sub);
    if (result.outcome === 'not_found') {
      return reply.code(404).send({ error: 'Compte introuvable.' });
    }
    if (result.outcome === 'self_forbidden') {
      return reply.code(400).send({ error: 'Impossible de sanctionner votre propre compte.' });
    }
    if (result.outcome === 'admin_protected') {
      return reply.code(403).send({ error: 'Un compte administrateur ne peut pas être sanctionné ici.' });
    }
    return { account: result.account };
  });

  app.get('/api/admin/suspects', { preHandler: guard }, async () => {
    const candidates = await adminRepo!.listSuspectCandidates();
    return {
      suspects: buildSuspectSignals(candidates),
      thresholds: suspectThresholdsSummary(),
    };
  });

  app.get('/api/admin/raids', { preHandler: guard }, async (req, reply) => {
    const parsed = listLimitQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Paramètre limit invalide.' });
    }
    const raids = await adminRepo!.listRaids(parsed.data.limit);
    const cycles = await adminRepo!.listRaidCycles?.() ?? [];
    return { raids, cycles };
  });

  app.patch('/api/admin/raid-cycles/:code', { preHandler: guard, bodyLimit: 2 * 1024 * 1024 }, async (req, reply) => {
    const params = z.object({ code: z.string().regex(/^(national|\d{2})$/) }).safeParse(req.params);
    const body = z.object({
      maxHealth: z.number().int().positive().max(2147483647),
      rewardXp: z.number().int().positive().max(2147483647),
      bossImage: z.string().max(1_500_000).optional(),
    }).safeParse(req.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({ error: 'Configuration du défi collectif invalide.' });
    }
    let image;
    try {
      image = body.data.bossImage ? decodeRaidBossImage(body.data.bossImage) : undefined;
    } catch (error) {
      if (!(error instanceof InvalidRaidBossImageError)) throw error;
      return reply.code(400).send({ error: error.message });
    }
    const updated = await adminRepo!.updateRaidCycle?.(
      params.data.code, body.data.maxHealth, body.data.rewardXp, image,
    );
    if (!updated) return reply.code(404).send({ error: 'Cycle de défi collectif introuvable.' });
    return { ok: true };
  });

  // Illustration publique d'un défi collectif (utilisée par l'appli mobile et le dashboard admin).
  app.get('/api/raids/:raidId/image', async (req, reply) => {
    const params = z.object({ raidId: z.string().uuid() }).safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({ error: 'Identifiant de défi collectif invalide.' });
    }
    const image = await adminRepo?.findRaidBossImage(params.data.raidId);
    if (!image) {
      return reply.code(404).send({ error: 'Pas d’image pour ce défi collectif.' });
    }
    return reply
      .header('Content-Type', image.mime)
      .header('Cache-Control', 'public, max-age=86400')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'")
      .send(image.bytes);
  });

  app.post('/api/admin/raids', { preHandler: guard, bodyLimit: 2 * 1024 * 1024 }, async (req, reply) => {
    const parsed = createRaidBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Configuration du défi collectif invalide.',
      });
    }
    let decodedImage = null;
    if (parsed.data.bossImage) {
      try {
        decodedImage = decodeRaidBossImage(parsed.data.bossImage);
      } catch (err) {
        if (err instanceof InvalidRaidBossImageError) {
          return reply.code(400).send({ error: err.message });
        }
        throw err;
      }
    }
    const { bossImage: _raw, ...rest } = parsed.data;
    const raid = await adminRepo!.createRaid({ ...rest, bossImage: decodedImage }, req.user.sub);
    onRaidChanged?.();
    return reply.code(201).send({ raid });
  });

  app.put(
    '/api/admin/raids/:id/image',
    { preHandler: guard, bodyLimit: 2 * 1024 * 1024 },
    async (req, reply) => {
      const params = raidParamsSchema.safeParse(req.params);
      if (!params.success) {
        return reply.code(400).send({ error: 'Identifiant de défi collectif invalide.' });
      }
      const parsed = raidImageUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: parsed.error.issues[0]?.message ?? 'Illustration invalide.',
        });
      }
      let decoded;
      try {
        decoded = decodeRaidBossImage(parsed.data.image);
      } catch (err) {
        if (err instanceof InvalidRaidBossImageError) {
          return reply.code(400).send({ error: err.message });
        }
        throw err;
      }
      const updatedAt = await adminRepo!.saveRaidBossImage(params.data.id, decoded, req.user.sub);
      if (!updatedAt) {
        return reply.code(404).send({ error: 'Défi collectif introuvable.' });
      }
      onRaidChanged?.();
      return { imageUrl: raidBossImagePath(params.data.id, updatedAt) };
    },
  );

  app.delete('/api/admin/raids/:id/image', { preHandler: guard }, async (req, reply) => {
    const params = raidParamsSchema.safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({ error: 'Identifiant de défi collectif invalide.' });
    }
    const removed = await adminRepo!.removeRaidBossImage(params.data.id, req.user.sub);
    if (!removed) {
      return reply.code(404).send({ error: 'Défi collectif introuvable.' });
    }
    onRaidChanged?.();
    return { imageUrl: null };
  });

  app.patch('/api/admin/raids/:id', { preHandler: guard }, async (req, reply) => {
    const params = raidParamsSchema.safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({ error: 'Identifiant de défi collectif invalide.' });
    }
    const parsed = updateRaidBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Modification du défi collectif invalide.',
      });
    }
    const raid = await adminRepo!.updateRaid(params.data.id, parsed.data, req.user.sub);
    if (!raid) {
      return reply.code(404).send({ error: 'Défi collectif introuvable.' });
    }
    onRaidChanged?.();
    return { raid };
  });

  // Parcours partagés (publiés par les joueurs #203 + communautaires 3+ joueurs) : liste, détail et retrait.
  app.get('/api/admin/routes', { preHandler: guard }, async (req, reply) => {
    const parsed = listLimitQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Paramètre limit invalide.' });
    }
    const [routes, communityRoutes] = await Promise.all([
      adminRepo!.listPublishedRoutes(parsed.data.limit),
      adminRepo!.listCommunityRoutes(parsed.data.limit),
    ]);
    return { routes, communityRoutes };
  });

  app.get('/api/admin/routes/:id', { preHandler: guard }, async (req, reply) => {
    const params = routeParamsSchema.safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({ error: 'Identifiant de parcours invalide.' });
    }
    const route = await adminRepo!.getLibraryRouteDetail(params.data.id);
    if (!route) {
      return reply.code(404).send({ error: 'Parcours introuvable.' });
    }
    return { route };
  });

  app.delete('/api/admin/routes/:id', { preHandler: guard }, async (req, reply) => {
    const params = routeParamsSchema.safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({ error: 'Identifiant de parcours invalide.' });
    }
    const removed = await adminRepo!.removePublishedRoute(params.data.id, req.user.sub);
    if (!removed) {
      return reply.code(404).send({ error: 'Parcours introuvable.' });
    }
    return reply.code(204).send();
  });

  app.get('/api/admin/audit-logs', { preHandler: guard }, async (req, reply) => {
    const parsed = listLimitQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Paramètre limit invalide.' });
    }
    const logs = await adminRepo!.listAuditLogs(parsed.data.limit);
    return { logs };
  });
}
