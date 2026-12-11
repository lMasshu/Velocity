import { z } from 'zod';
import type { PasswordResetMailer } from '../../core/ports/passwordResetRepository.js';
import { checkMailSetup, mailTransport } from './mailTransport.js';

/** Page de l'application web qui lit le jeton dans le fragment de l'adresse. */
export const PASSWORD_RESET_PATH = '/reinitialiser-mot-de-passe';

const config = z.object({
  PASSWORD_RESET_WEB_ORIGIN: z.string().url(),
  PASSWORD_RESET_MAIL_FROM: z.string().email(),
  RESEND_API_KEY: z.string().optional(),
});

/**
 * Expéditeur des liens « Mot de passe oublié », ou `undefined` si la fonction n'est pas
 * configurée (les routes répondent alors 503). Même transport que le courriel RGPD.
 */
export function passwordResetMail(env: NodeJS.ProcessEnv): PasswordResetMailer | undefined {
  if (!env.PASSWORD_RESET_WEB_ORIGIN?.trim() && !env.PASSWORD_RESET_MAIL_FROM?.trim()) {
    return undefined;
  }
  const parsed = config.safeParse(env);
  if (!parsed.success) {
    throw new Error('Configurer PASSWORD_RESET_WEB_ORIGIN et PASSWORD_RESET_MAIL_FROM ensemble.');
  }
  const settings = parsed.data;
  const site = new URL(settings.PASSWORD_RESET_WEB_ORIGIN);
  const transport = {
    from: settings.PASSWORD_RESET_MAIL_FROM,
    localMailpit: env.PASSWORD_RESET_LOCAL_MAILPIT === 'true',
    resendApiKey: settings.RESEND_API_KEY,
  };
  checkMailSetup(env, site, transport,
    'Configurer une origine web HTTPS et RESEND_API_KEY pour la réinitialisation du mot de passe.');
  const send = mailTransport(transport);
  return {
    async sendResetLink(email, token) {
      const link = new URL(PASSWORD_RESET_PATH, site);
      // Le fragment ne passe ni dans les journaux HTTP ni dans l’en-tête Referer.
      link.hash = `jeton=${token}`;
      await send(email, 'Réinitialiser votre mot de passe Velocity',
        `Pour choisir un nouveau mot de passe Velocity, ouvrez ce lien :\n${link.href}\n\n` +
        'Ce lien expire dans 30 minutes et ne sert qu’une fois. Les appareils connectés à votre ' +
        'compte seront déconnectés.\n\nSi vous n’avez pas demandé cette réinitialisation, ' +
        'ignorez ce message : votre mot de passe actuel reste valable.');
    },
  };
}
