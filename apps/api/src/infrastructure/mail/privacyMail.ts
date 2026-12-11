import { z } from 'zod';
import type { PrivacyOptions } from '../http/privacyRoutes.js';
import { checkMailSetup, mailTransport, smtpSettings } from './mailTransport.js';

const config = z.object({
  PRIVACY_CONTACT_EMAIL: z.string().email(),
  PRIVACY_MAIL_FROM: z.string().email(),
  PRIVACY_WEB_ORIGIN: z.string().url(),
  PRIVACY_PILOT_EMAILS: z.string().transform((value) =>
    value.split(',').map((email) => email.trim().toLowerCase()).filter(Boolean),
  ).pipe(z.array(z.string().email()).min(1)),
  RESEND_API_KEY: z.string().optional(),
  PRIVACY_PILOT_RETENTION_DAYS: z.coerce.number().int().min(7).max(365),
});

export function privacyPilotMail(env: NodeJS.ProcessEnv): (
  Omit<PrivacyOptions, 'repository'> & {
    sendReceipt(email: string, requestId: string): Promise<void>;
    retentionDays: number;
  }
) | undefined {
  if (env.PRIVACY_PILOT !== 'true') return undefined;
  const parsed = config.safeParse(env);
  if (!parsed.success) throw new Error('Configuration courriel RGPD de recette incomplète.');
  const settings = parsed.data;
  const site = new URL(settings.PRIVACY_WEB_ORIGIN);
  const transport = {
    from: settings.PRIVACY_MAIL_FROM,
    localMailpit: env.PRIVACY_LOCAL_MAILPIT === 'true',
    resendApiKey: settings.RESEND_API_KEY,
    smtp: smtpSettings(env),
  };
  checkMailSetup(env, site, transport,
    'Configurer une origine web valide et le transport de courriel de recette.');
  const allowed = new Set(settings.PRIVACY_PILOT_EMAILS);
  const canSubmit = (email: string) => allowed.has(email.toLowerCase());
  const sendMail = mailTransport(transport);
  async function send(email: string, subject: string, text: string, idempotencyKey?: string) {
    if (!canSubmit(email)) throw new Error('Adresse hors recette.');
    await sendMail(email, subject, text, idempotencyKey);
  }
  return {
    contact: settings.PRIVACY_CONTACT_EMAIL,
    webOrigin: site.origin,
    canSubmit,
    retentionDays: settings.PRIVACY_PILOT_RETENTION_DAYS,
    async sendConfirmation(email, token) {
      const link = new URL('/mes-donnees', site);
      // Le fragment ne passe ni dans les journaux HTTP ni dans l’en-tête Referer.
      link.hash = `confirmation=${token}`;
      await send(email, 'Confirmer votre demande de suppression de compte Velocity',
        `Confirmez votre demande de suppression en vous connectant à Velocity :\n${link.href}\n\nCe lien expire dans 30 minutes. Si vous n’avez pas demandé cette suppression, ignorez ce message.`);
    },
    async sendReceipt(email, requestId) {
      await send(email, 'Clôture de votre demande de suppression Velocity',
        'Le traitement de votre demande de suppression de compte Velocity est terminé.',
        `velocity-erasure-${requestId}`);
    },
  };
}
