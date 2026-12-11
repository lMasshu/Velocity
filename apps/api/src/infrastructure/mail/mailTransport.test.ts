import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendMail = vi.fn();
const createTransport = vi.fn((_options: unknown) => ({ sendMail }));
vi.mock('nodemailer', () => ({ default: { createTransport } }));

const { checkMailSetup, mailTransport, smtpSettings } = await import('./mailTransport.js');

const gmail = { host: 'smtp.gmail.com', port: 465, user: 'velocity@gmail.com', password: 'abcd efgh ijkl mnop' };
const site = new URL('https://10.1.136.55');

describe('smtpSettings', () => {
  it('reste désactivé sans SMTP_HOST', () => {
    expect(smtpSettings({})).toBeUndefined();
    expect(smtpSettings({ SMTP_HOST: '  ' })).toBeUndefined();
  });

  it('lit les quatre variables ensemble', () => {
    expect(smtpSettings({
      SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '465', SMTP_USER: 'velocity@gmail.com', SMTP_PASSWORD: 'abcd efgh ijkl mnop',
    })).toEqual(gmail);
  });

  it('refuse une configuration incomplète ou un port non chiffré', () => {
    expect(() => smtpSettings({ SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '465', SMTP_USER: 'velocity@gmail.com' }))
      .toThrow(/ensemble/);
    expect(() => smtpSettings({
      SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '25', SMTP_USER: 'velocity@gmail.com', SMTP_PASSWORD: 'x',
    })).toThrow(/465 ou 587/);
  });
});

describe('checkMailSetup', () => {
  it('accepte SMTP sans clé Resend', () => {
    expect(() => checkMailSetup({}, site, { from: gmail.user, localMailpit: false, smtp: gmail }, 'ko')).not.toThrow();
  });

  it('exige toujours un transport et une origine HTTPS', () => {
    expect(() => checkMailSetup({}, site, { from: gmail.user, localMailpit: false }, 'ko')).toThrow('ko');
    expect(() => checkMailSetup({}, new URL('http://10.1.136.55'),
      { from: gmail.user, localMailpit: false, smtp: gmail }, 'ko')).toThrow('ko');
  });
});

describe('mailTransport', () => {
  beforeEach(() => {
    sendMail.mockReset();
    createTransport.mockClear();
  });

  it('envoie par SMTP en TLS, sans passer par Resend', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    sendMail.mockResolvedValue({});
    await mailTransport({ from: gmail.user, localMailpit: false, resendApiKey: 're_x', smtp: gmail })(
      'joueur@example.com', 'Sujet', 'Texte');
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({
      host: 'smtp.gmail.com', port: 465, secure: true, requireTLS: true,
      auth: { user: gmail.user, pass: gmail.password },
    }));
    expect(sendMail).toHaveBeenCalledWith({ from: gmail.user, to: 'joueur@example.com', subject: 'Sujet', text: 'Texte' });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('utilise STARTTLS sur 587', () => {
    mailTransport({ from: gmail.user, localMailpit: false, smtp: { ...gmail, port: 587 } });
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({ port: 587, secure: false, requireTLS: true }));
  });

  it('remplace l’erreur SMTP par un message sans détail du serveur', async () => {
    sendMail.mockRejectedValue(new Error('535 Username and Password not accepted for velocity@gmail.com'));
    await expect(mailTransport({ from: gmail.user, localMailpit: false, smtp: gmail })('a@b.fr', 's', 't'))
      .rejects.toThrow('Le serveur SMTP n’a pas accepté le courriel.');
  });
});
