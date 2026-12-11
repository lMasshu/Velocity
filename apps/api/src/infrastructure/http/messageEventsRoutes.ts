import type { ServerResponse } from 'node:http';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { IMessageEventBus, MessageSignal } from '../../core/ports/messageEvents.js';

/**
 * Durée de vie d'un flux : 5 minutes. Les droits ne sont vérifiés qu'à l'ouverture
 * (`authenticate`) ; fermer chaque flux à l'échéance oblige le client à se reconnecter, donc à
 * repasser par `authenticate`, qui refuse une session révoquée (mot de passe réinitialisé,
 * `session_version`) ou un compte sanctionné. Sans cela, un jeton volé garderait un flux ouvert
 * indéfiniment et continuerait de révéler qui écrit au joueur et quand.
 */
export const MESSAGE_STREAM_MAX_MS = 5 * 60_000;

/**
 * Bornes des flux ouverts : par joueur (plusieurs appareils), pour toute l'instance, et durée
 * de vie de chacun (`MESSAGE_STREAM_MAX_MS` par défaut, plus courte dans les tests).
 */
export interface MessageStreamLimits {
  perPlayer: number;
  total: number;
  maxDurationMs?: number;
}

export const DEFAULT_MESSAGE_STREAM_LIMITS: MessageStreamLimits = {
  perPlayer: 3,
  total: 512,
  maxDurationMs: MESSAGE_STREAM_MAX_MS,
};

/**
 * « En train d'écrire » (`POST /api/friends/:id/typing`, `POST /api/group-chats/:groupId/typing`) :
 * 20 par minute et par joueur, chaque route son compteur. L'application en envoie un toutes les
 * 3 s au plus ; au-delà, le `429` est sans conséquence pour elle.
 */
export const TYPING_RATE_LIMIT = 20;

/** Battement : Nginx coupe une réponse muette au bout de 60 s (`proxy_read_timeout`). */
const HEARTBEAT_MS = 20_000;

/** Flux ouvert : son joueur et la fermeture qui le retire de partout. */
interface OpenStream {
  playerId: string;
  close: (mode: 'end' | 'destroy') => void;
}

/** Ligne SSE d'un signal : identifiants seulement, dans l'ordre des clés du contrat. */
export function messageSignalLine(signal: MessageSignal): string {
  return `data: ${JSON.stringify(signal)}\n\n`;
}

/**
 * Flux Server-Sent Events de la messagerie (`GET /api/messages/events`), même modèle que
 * `GET /api/raids/events` : chaque signal destiné au joueur du jeton est écrit en une ligne
 * `data:` JSON. Un signal manqué (flux coupé) n'est jamais rejoué : le client relit tout à la
 * reconnexion. Contrat : docs/api-reference.md, « Messagerie en temps réel ».
 */
export function registerMessageEventsRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  bus: IMessageEventBus,
  limits: MessageStreamLimits = DEFAULT_MESSAGE_STREAM_LIMITS,
): void {
  const streams = new Map<ServerResponse, OpenStream>();

  app.get('/api/messages/events', { preHandler: authenticate }, (req, reply) => {
    const playerId = req.user.sub;
    const playerStreams = [...streams.values()].filter((stream) => stream.playerId === playerId).length;
    if (playerStreams >= limits.perPlayer) {
      return reply.code(429).send({ error: 'Trop de flux de messagerie ouverts pour ce compte.' });
    }
    if (streams.size >= limits.total) {
      return reply
        .header('Retry-After', '10')
        .code(503)
        .send({ error: 'Messagerie en direct temporairement indisponible.' });
    }

    reply.hijack();
    const raw = reply.raw;
    // En-têtes déjà posés par les crochets (CORS), que `hijack` ne transmet pas.
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) raw.setHeader(name, value);
    }
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'X-Accel-Buffering': 'no',
    });

    let closed = false;
    let heartbeat: NodeJS.Timeout | undefined;
    let expiry: NodeJS.Timeout | undefined;
    let unsubscribe = () => {};

    /** Retire le flux de partout, une seule fois, puis ferme la réponse. */
    const close = (mode: 'end' | 'destroy') => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      clearTimeout(expiry);
      unsubscribe();
      streams.delete(raw);
      if (mode === 'destroy') raw.destroy();
      else raw.end();
    };

    /** Écriture refusée par le tampon (client qui ne lit plus) : le flux est fermé. */
    const write = (chunk: string) => {
      if (closed) return;
      if (!raw.write(chunk)) close('destroy');
    };

    raw.on('close', () => close('end'));
    raw.on('error', () => close('destroy'));
    streams.set(raw, { playerId, close });
    write(': connecté\n\n');
    // Client parti avant l'inscription de l'écouteur `close`, ou premier commentaire refusé :
    // rien ne doit rester ouvert ni abonné.
    if (!raw.socket || raw.socket.destroyed) close('destroy');
    if (closed) return;

    unsubscribe = bus.subscribe(playerId, (signal) => write(messageSignalLine(signal)));
    heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS);
    // Échéance : fin de réponse normale, annoncée pour que le client la distingue d'une coupure
    // et se reconnecte aussitôt, droits revérifiés.
    expiry = setTimeout(() => {
      write(': renouvellement\n\n');
      close('end');
    }, limits.maxDurationMs ?? MESSAGE_STREAM_MAX_MS);
  });

  app.addHook('preClose', async () => {
    for (const stream of [...streams.values()]) stream.close('end');
  });
}
