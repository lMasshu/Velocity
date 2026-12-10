import type { FastifyInstance } from 'fastify';

/** Page d'accueil et sonde de santé (healthchecks Docker, CI et déploiement). */
export function registerSystemRoutes(app: FastifyInstance): void {
  // 0. Root info route
  app.get('/', async () => {
    return {
      service: 'velocity-api',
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
      service: 'velocity-api',
      timestamp: new Date().toISOString(),
    };
  });
}
