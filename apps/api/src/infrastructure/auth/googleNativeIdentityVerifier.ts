import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { GoogleIdentity } from '../../core/services/authService.js';

export interface NativeGoogleVerifier {
  verify(idToken: string, nonce: string): Promise<GoogleIdentity>;
}

export class GoogleNativeIdentityVerifier implements NativeGoogleVerifier {
  constructor(
    private readonly audience: string,
    private readonly keys: JWTVerifyGetKey = createRemoteJWKSet(
      new URL('https://www.googleapis.com/oauth2/v3/certs'),
    ),
  ) {}

  async verify(idToken: string, nonce: string): Promise<GoogleIdentity> {
    const { payload } = await jwtVerify(idToken, this.keys, {
      algorithms: ['RS256'],
      audience: this.audience,
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      requiredClaims: ['sub', 'iat', 'exp', 'nonce'],
      maxTokenAge: '5 minutes',
    });
    if (!payload.sub || payload.nonce !== nonce) {
      throw new Error('Preuve Google invalide.');
    }
    return {
      // N'activer ce vérificateur qu'après validation de ce format sur le tenant Auth0.
      sub: `google-oauth2|${payload.sub}`,
      email: typeof payload.email === 'string' ? payload.email : '',
      emailVerified: payload.email_verified === true && typeof payload.email === 'string' && payload.email.length > 0,
      name: typeof payload.name === 'string' ? payload.name : undefined,
    };
  }
}
