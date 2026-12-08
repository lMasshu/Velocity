import { generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { GoogleNativeIdentityVerifier } from './googleNativeIdentityVerifier.js';

describe('GoogleNativeIdentityVerifier', () => {
  it('vérifie la signature, l’audience, l’émetteur, l’expiration et le nonce', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const verifier = new GoogleNativeIdentityVerifier('web-client', async () => publicKey);
    const token = (audience: string, issuer = 'https://accounts.google.com', expiry = '2m') =>
      new SignJWT({ nonce: 'challenge', email: 'test@example.com', email_verified: true })
        .setProtectedHeader({ alg: 'RS256' }).setSubject('1234').setIssuer(issuer)
        .setAudience(audience).setIssuedAt().setExpirationTime(expiry).sign(privateKey);

    await expect(verifier.verify(await token('web-client'), 'challenge')).resolves.toMatchObject({
      sub: 'google-oauth2|1234',
      emailVerified: true,
    });
    await expect(verifier.verify(await token('other-client'), 'challenge')).rejects.toThrow();
    await expect(verifier.verify(await token('web-client'), 'other-challenge')).rejects.toThrow();
    await expect(verifier.verify(await token('web-client', 'https://example.com'), 'challenge')).rejects.toThrow();
    await expect(verifier.verify(await token('web-client', 'accounts.google.com', '-2m'), 'challenge')).rejects.toThrow();
  });
});
