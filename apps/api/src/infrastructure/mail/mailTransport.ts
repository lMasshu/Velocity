/** Envoi d'un courriel texte par Resend, ou par Mailpit en recette locale. */
export type SendMail = (
  to: string,
  subject: string,
  text: string,
  idempotencyKey?: string,
) => Promise<void>;

export interface MailTransportOptions {
  from: string;
  /** Mailpit local (`http://127.0.0.1:8025`) au lieu de Resend. */
  localMailpit: boolean;
  resendApiKey?: string;
}

/**
 * Vérifie l'origine web des liens envoyés et le transport choisi. Mailpit est réservé à la
 * recette locale sur la boucle locale ; ailleurs, l'origine est en HTTPS et Resend configuré.
 * @throws Error avec `message` si la configuration n'est pas sûre.
 */
export function checkMailSetup(
  env: NodeJS.ProcessEnv,
  site: URL,
  options: MailTransportOptions,
  message: string,
): void {
  const localOrigin = site.protocol === 'http:' &&
    (site.hostname === 'localhost' || site.hostname === '127.0.0.1');
  if (options.localMailpit && (env.NODE_ENV === 'production' || env.HOST !== '127.0.0.1' || !localOrigin)) {
    throw new Error('Mailpit est réservé à la recette locale sur la boucle locale.');
  }
  if ((!options.localMailpit && (site.protocol !== 'https:' || !options.resendApiKey?.trim())) ||
      site.username || site.password || site.pathname !== '/' || site.search || site.hash) {
    throw new Error(message);
  }
}

export function mailTransport(options: MailTransportOptions): SendMail {
  return async (to, subject, text, idempotencyKey) => {
    if (options.localMailpit) {
      const localResponse = await fetch('http://127.0.0.1:8025/api/v1/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          From: { Email: options.from },
          To: [{ Email: to }],
          Subject: subject,
          Text: text,
        }),
      });
      if (!localResponse.ok) throw new Error('Mailpit n’a pas accepté le courriel.');
      return;
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.resendApiKey}`,
        'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        from: options.from,
        to: [to],
        subject,
        text,
      }),
    });
    if (!res.ok) throw new Error('Le prestataire n’a pas accepté le courriel.');
  };
}
