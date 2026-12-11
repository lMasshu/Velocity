import type { PlayerProfileDto } from "./players";
import { HttpClient } from "./http";

/** Session ouverte par l'inscription ou la connexion. */
export interface AuthSession {
  /** Jeton de session signé par l'API, à envoyer en `Authorization: Bearer`. */
  token: string;
  player: PlayerProfileDto;
}

export interface RegisterDto {
  email: string;
  password: string;
  username: string;
}

export class AuthApi extends HttpClient {
  /** Crée un compte e-mail + mot de passe et ouvre une session. */
  register(data: RegisterDto): Promise<AuthSession> {
    return this.authRequest("/api/auth/register", data);
  }

  /** Ouvre une session avec e-mail + mot de passe. */
  login(email: string, password: string): Promise<AuthSession> {
    return this.authRequest("/api/auth/login", { email, password });
  }

  /**
   * Demande un lien de réinitialisation. Renvoie le message du serveur, identique que
   * l'adresse ait un compte ou non.
   */
  async requestPasswordReset(email: string): Promise<string> {
    const { message } = await this.authRequest<{ message: string }>(
      "/api/auth/password/forgot",
      { email },
    );
    return message;
  }

  /** Choisit un nouveau mot de passe avec le jeton du lien reçu par e-mail. */
  async resetPassword(token: string, password: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/auth/password/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password }),
    });
    if (!res.ok) throw await this.toError(res);
  }

  /** Échange l'ID token Auth0 (connexion Google) contre une session Velocity. */
  loginWithGoogle(idToken: string): Promise<AuthSession> {
    return this.authRequest("/api/auth/google", { idToken });
  }

  nativeGoogleOptions(): Promise<{ attemptId: string; nonce: string }> {
    return this.authRequest("/api/auth/google/native/options", {});
  }

  async nativeGoogleLinkOptions(): Promise<{
    attemptId: string;
    nonce: string;
  }> {
    const response = await this.authorizedFetch(
      "/api/auth/google/link/options",
      { method: "POST" },
    );
    return response.json();
  }

  async linkGoogle(
    password: string,
    idToken: string,
    attemptId?: string,
  ): Promise<PlayerProfileDto> {
    const response = await this.authorizedFetch("/api/auth/google/link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, idToken, attemptId }),
    });
    return response.json();
  }

  loginWithNativeGoogle(
    attemptId: string,
    idToken: string,
  ): Promise<AuthSession & { created: boolean }> {
    return this.authRequest("/api/auth/google/native", { attemptId, idToken });
  }

  passkeyLoginOptions(): Promise<{ attemptId: string; publicKey: unknown }> {
    return this.authRequest("/api/auth/passkeys/login/options", {});
  }

  loginWithPasskey(
    attemptId: string,
    credential: unknown,
  ): Promise<AuthSession> {
    return this.authRequest("/api/auth/passkeys/login/verify", {
      attemptId,
      credential,
    });
  }

  async listPasskeys(): Promise<{ id: string; createdAt: string }[]> {
    const response = await this.authorizedFetch("/api/players/me/passkeys", {
      method: "GET",
    });
    return response.json();
  }

  async passkeyRegistrationOptions(): Promise<{
    attemptId: string;
    publicKey: unknown;
  }> {
    const response = await this.authorizedFetch(
      "/api/players/me/passkeys/options",
      { method: "POST" },
    );
    return response.json();
  }

  async registerPasskey(attemptId: string, credential: unknown): Promise<void> {
    await this.authorizedFetch("/api/players/me/passkeys/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attemptId, credential }),
    });
  }

  async removePasskey(id: string): Promise<void> {
    await this.authorizedFetch(
      `/api/players/me/passkeys/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  }
}
