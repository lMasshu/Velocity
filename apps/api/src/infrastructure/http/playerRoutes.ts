import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import {
  PRACTICED_SPORTS,
  ACCOUNT_VISIBILITIES,
  TRACK_MASK_METERS,
  TRACK_VISIBILITIES,
  activeAccountRestriction,
  toPlayerProfile,
  toPublicPlayer,
} from '../../core/entities/player.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';
import type { ITeamRepository } from '../../core/ports/teamRepository.js';
import { AvatarService, InvalidAvatarError } from '../../core/services/avatarService.js';
import { firstIssue } from './commonSchemas.js';

/** Sport pratiqué affiché sur le profil ; `null` l'efface. */
/** Visibilité du compte pour les autres joueurs. */
const accountVisibilitySchema = z.object({
  accountVisibility: z.enum(ACCOUNT_VISIBILITIES),
});

/** Carte des sorties : qui la voit, et rayon masqué autour du départ et de l'arrivée. */
const trackPrivacySchema = z.strictObject({
  visibility: z.enum(TRACK_VISIBILITIES),
  maskMeters: z.literal(TRACK_MASK_METERS),
});

/** « Vu » des conversations (#222) : le montrer à ses amis et voir le leur, réciproque. */
const readReceiptsSchema = z.strictObject({
  readReceipts: z.boolean(),
});

const practicedSportSchema = z.object({
  practicedSport: z.enum(PRACTICED_SPORTS).nullable(),
});

const avatarUploadSchema = z.object({
  /** Data URL « data:image/jpeg;base64,… » (base64 d'une image de 256 Ko au plus). */
  image: z.string({ error: "L'image est obligatoire" }).max(400_000, 'Image trop lourde (256 Ko maximum).'),
});

/** Profil du joueur connecté, profil public et photo de profil. */
export function registerPlayerRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  playerRepo: IPlayerRepository,
  teamRepo: ITeamRepository,
  avatarService: AvatarService,
  /** Appelé après chaque réglage de la carte enregistré ; ne doit pas échouer. */
  onTrackPrivacyChanged: (playerId: string) => Promise<void>,
): void {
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

  app.put('/api/players/me/track-privacy', { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const parsed = trackPrivacySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: `Réglage de la carte invalide : visibilité owner ou followers, rayon parmi ${TRACK_MASK_METERS.join(', ')} m.`,
      });
    }
    if (!(await playerRepo.findById(req.user.sub))) {
      return reply.status(401).send({ error: 'Authentification requise' });
    }
    const player = await playerRepo.updateTrackPrivacy(req.user.sub, parsed.data);
    // Les parcours de la bibliothèque créés par ce joueur suivent son nouveau rayon.
    await onTrackPrivacyChanged(req.user.sub);
    return toPlayerProfile(player);
  });

  app.put('/api/players/me/read-receipts', { preHandler: authenticate }, async (req, reply) => {
    const parsed = readReceiptsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Réglage « Vu » invalide : readReceipts vaut true ou false.' });
    }
    if (!(await playerRepo.findById(req.user.sub))) {
      return reply.status(401).send({ error: 'Authentification requise' });
    }
    const player = await playerRepo.updateReadReceipts(req.user.sub, parsed.data.readReceipts);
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
}
