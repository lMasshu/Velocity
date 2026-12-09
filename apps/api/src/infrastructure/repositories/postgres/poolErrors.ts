import type pg from 'pg';

/**
 * Un client inactif coupé par PostgreSQL (redémarrage, `57P01`…) émet `error` sur le pool :
 * sans écouteur, Node arrête tout le processus. Le pool écarte déjà ce client et en ouvre
 * un neuf à la requête suivante ; on se contente de tracer le code, jamais la connexion.
 */
export function tolerateIdleClientErrors<T extends pg.Pool>(pool: T, label: string): T {
  pool.on('error', (error: Error & { code?: string }) => {
    console.error(`Connexion PostgreSQL inactive interrompue (${label}, code ${error.code ?? 'inconnu'})`);
  });
  return pool;
}
