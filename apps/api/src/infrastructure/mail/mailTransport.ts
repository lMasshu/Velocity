import nodemailer from 'nodemailer';
import { z } from 'zod';

/** Envoi d'un courriel texte par SMTP, par Resend, ou par Mailpit en recette locale. */
export type SendMail = (
  to: string,
  subject: string,
  text: string,
  idempotencyKey?: string,
) => Promise<void>;

export interface SmtpSettings {
  host: string;
  port: number;
  user: string;
  password: string;
}

export interface MailTransportOptions {
  from: string;
  /** Mailpit local (`http://127.0.0.1:8025`) au lieu de Resend. */
  localMailpit: boolean;
  resendApiKey?: string;
  /** Serveur SMTP authentifié (Gmail, par exemple), prioritaire sur Resend. */
  smtp?: SmtpSettings;
}

const smtpConfig = z.object({
  SMTP_HOST: z.string().trim().min(1),
  SMTP_PORT: z.coerce.number().int().refine((port) => port === 465 || port === 587),
  SMTP_USER: z.string().trim().min(1),
  SMTP_PASSWORD: z.string().min(1),
});

/**
 * Serveur SMTP lu dans l'environnement, ou `undefined` si `SMTP_HOST` est vide.
 * @throws Error si `SMTP_HOST` est renseigné sans port (465 ou 587), utilisateur ou mot de passe.
 */
export function smtpSettings(env: NodeJS.ProcessEnv): SmtpSettings | undefined {
  if (!env.SMTP_HOST?.trim()) return undefined;
  const parsed = smtpConfig.safeParse(env);
  if (!parsed.success) {
    throw new Error('Configurer SMTP_HOST, SMTP_PORT (465 ou 587), SMTP_USER et SMTP_PASSWORD ensemble.');
  }
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD } = parsed.data;
  return { host: SMTP_HOST, port: SMTP_PORT, user: SMTP_USER, password: SMTP_PASSWORD };
}

/**
 * Vérifie l'origine web des liens envoyés et le transport choisi. Mailpit est réservé à la
 * recette locale sur la boucle locale ; ailleurs, l'origine est en HTTPS et SMTP ou Resend configuré.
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
  const remoteTransport = Boolean(options.smtp) || Boolean(options.resendApiKey?.trim());
  if ((!options.localMailpit && (site.protocol !== 'https:' || !remoteTransport)) ||
      site.username || site.password || site.pathname !== '/' || site.search || site.hash) {
    throw new Error(message);
  }
}

export function mailTransport(options: MailTransportOptions): SendMail {
  const smtp = options.smtp && !options.localMailpit
    ? nodemailer.createTransport({
      host: options.smtp.host,
      port: options.smtp.port,
      // 465 : TLS dès la connexion ; 587 : STARTTLS exigé, jamais de mot de passe en clair.
      secure: options.smtp.port === 465,
      requireTLS: true,
      auth: { user: options.smtp.user, pass: options.smtp.password },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
    })
    : undefined;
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
    if (smtp) {
      // shortcut: SMTP n'a pas de clé d'idempotence, un renvoi après une erreur réseau peut doubler le courriel.
      try {
        await smtp.sendMail({ from: options.from, to, subject, text });
      } catch {
        throw new Error('Le serveur SMTP n’a pas accepté le courriel.');
      }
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
