import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useAuth0 } from "@auth0/auth0-react";
import {
  ApiClient,
  ApiError,
  apiClient as defaultApiClient,
  AuthSession,
  PlayerProfileDto,
  RegisterDto,
} from "../services/apiClient";
import { AuthContext, AuthContextValue, AuthStatus } from "./authContext";
import { disarmPush, isAndroidPush } from "../services/androidPush";
import {
  androidCredentials,
  androidGoogleClientId,
  androidPasskeysConfigured,
  canUseAndroidPasswords,
} from "./androidCredentials";
import {
  clearSessionToken,
  readSessionToken,
  readSessionPlayer,
  writeSessionPlayer,
  writeSessionToken,
} from "./sessionStorage";

function isAuth0Configured(): boolean {
  return Boolean(
    import.meta.env.VITE_AUTH0_DOMAIN && import.meta.env.VITE_AUTH0_CLIENT_ID,
  );
}

export interface AuthProviderProps {
  children: ReactNode;
  client?: ApiClient;
  /**
   * Appelé après une connexion ou une inscription réussie (pas lors de la
   * restauration d'une session au lancement), juste avant l'affichage de l'appli.
   */
  onSignIn?: () => void;
}

/**
 * Session Stride Quest : comptes e-mail + mot de passe gérés par l'API, et
 * « Continuer avec Google » via Auth0 (l'ID token est échangé contre une session API).
 */
function AuthProvider({
  children,
  client = defaultApiClient,
  onSignIn,
}: AuthProviderProps) {
  const { loginWithPopup, getIdTokenClaims, logout: auth0Logout } = useAuth0();
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [player, setPlayer] = useState<PlayerProfileDto | null>(null);
  const googleClientId = androidGoogleClientId();
  const googleAvailable = Boolean(googleClientId) || isAuth0Configured();
  const storedPasswordAvailable = canUseAndroidPasswords();
  const [passkeysAvailable, setPasskeysAvailable] = useState(false);
  const [passkeyOffer, setPasskeyOffer] = useState(false);
  const dismissPasskeyOffer = useCallback(() => setPasskeyOffer(false), []);

  useEffect(() => {
    if (!androidPasskeysConfigured()) return;
    let active = true;
    void androidCredentials
      .supportsPasskeys()
      .then(({ supported }) => {
        if (active) setPasskeysAvailable(supported);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const endSession = useCallback(
    (pushDisarmed = false) => {
      if (!pushDisarmed) void disarmPush().catch(() => undefined);
      clearSessionToken();
      client.setAuthToken(undefined);
      setPasskeyOffer(false);
      setPlayer(null);
      setStatus("anonymous");
    },
    [client],
  );

  useEffect(() => {
    if (!isAndroidPush() || status !== "anonymous") return;
    const retry = () => {
      void disarmPush().catch(() => undefined);
    };
    retry();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [status]);

  const startSession = useCallback(
    (session: AuthSession) => {
      writeSessionToken(session.token);
      writeSessionPlayer(session.player);
      client.setAuthToken(session.token);
      onSignIn?.();
      setPlayer(session.player);
      setStatus("authenticated");
    },
    [client, onSignIn],
  );

  // Session expirée ou révoquée pendant l'utilisation : retour à l'écran de connexion.
  useEffect(() => {
    client.onUnauthorized(endSession);
    return () => client.onUnauthorized(undefined);
  }, [client, endSession]);

  // Restauration de la session au lancement de l'appli.
  useEffect(() => {
    const token = readSessionToken();
    if (!token) {
      setStatus("anonymous");
      return;
    }
    let cancelled = false;
    client.setAuthToken(token);
    client
      .getCurrentPlayer()
      .then((profile) => {
        if (cancelled) return;
        setPlayer(profile);
        writeSessionPlayer(profile);
        setStatus("authenticated");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 401) {
          endSession();
        } else {
          // Serveur injoignable : on garde la session, le profil se rechargera plus tard.
          setPlayer(readSessionPlayer());
          setStatus("authenticated");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, endSession]);

  const login = useCallback(
    async (email: string, password: string) => {
      const session = await client.login(email, password);
      startSession(session);
      if (storedPasswordAvailable) {
        void androidCredentials
          .createPassword({ id: session.player.email, password })
          .catch(() => undefined);
      }
    },
    [client, startSession, storedPasswordAvailable],
  );

  const register = useCallback(
    async (data: RegisterDto) => {
      const session = await client.register(data);
      startSession(session);
      const version = client.authSessionVersion;
      const savePassword = storedPasswordAvailable
        ? androidCredentials
            .createPassword({
              id: session.player.email,
              password: data.password,
            })
            .catch(() => undefined)
        : Promise.resolve();
      if (passkeysAvailable)
        void savePassword.then(() => {
          if (version === client.authSessionVersion) setPasskeyOffer(true);
        });
    },
    [client, passkeysAvailable, startSession, storedPasswordAvailable],
  );

  const loginWithStoredPassword = useCallback(async () => {
    const version = client.authSessionVersion;
    const [google, passkey] = await Promise.all([
      googleClientId
        ? client.nativeGoogleOptions().catch(() => undefined)
        : undefined,
      passkeysAvailable
        ? client.passkeyLoginOptions().catch(() => undefined)
        : undefined,
    ]);
    if (!storedPasswordAvailable && !google && !passkey)
      return "unavailable" as const;
    if (version !== client.authSessionVersion) return "cancelled" as const;
    const result = await androidCredentials.getCredential({
      password: storedPasswordAvailable,
      googleClientId: google ? googleClientId : undefined,
      googleNonce: google?.nonce,
      passkey: passkey ? JSON.stringify(passkey.publicKey) : undefined,
    });
    if (version !== client.authSessionVersion) return "cancelled" as const;
    let session: AuthSession & { created?: boolean };
    switch (result.type) {
      case "password":
        if (!storedPasswordAvailable) return "unavailable" as const;
        session = await client.login(result.id, result.password);
        break;
      case "google":
        if (!google) return "unavailable" as const;
        session = await client.loginWithNativeGoogle(
          google.attemptId,
          result.idToken,
        );
        break;
      case "passkey":
        if (!passkey) return "unavailable" as const;
        session = await client.loginWithPasskey(
          passkey.attemptId,
          JSON.parse(result.response),
        );
        break;
      default:
        return result.type;
    }
    if (version !== client.authSessionVersion) return "cancelled" as const;
    startSession(session);
    if (passkeysAvailable && session.created) setPasskeyOffer(true);
    return "signedIn" as const;
  }, [
    client,
    googleClientId,
    passkeysAvailable,
    startSession,
    storedPasswordAvailable,
  ]);

  const loginWithGoogle = useCallback(async () => {
    if (googleClientId) {
      const version = client.authSessionVersion;
      const attempt = await client.nativeGoogleOptions().catch(() => undefined);
      if (attempt) {
        if (version !== client.authSessionVersion) return;
        const result = await androidCredentials.getCredential({
          password: false,
          googleOnly: true,
          googleClientId,
          googleNonce: attempt.nonce,
        });
        if (
          version !== client.authSessionVersion ||
          result.type === "cancelled"
        )
          return;
        if (result.type === "google") {
          const session = await client.loginWithNativeGoogle(
            attempt.attemptId,
            result.idToken,
          );
          if (version === client.authSessionVersion) {
            startSession(session);
            if (passkeysAvailable && session.created) setPasskeyOffer(true);
          }
          return;
        }
      }
    }
    if (!isAuth0Configured()) {
      throw new ApiError(
        "La connexion Google n'est pas encore configurée.",
        503,
      );
    }
    await loginWithPopup({
      authorizationParams: {
        connection: "google-oauth2",
        ...(passkeysAvailable ? { max_age: 0 } : {}),
      },
    });
    const idToken = (await getIdTokenClaims())?.__raw;
    if (!idToken) throw new ApiError("Connexion Google annulée.", 401);
    startSession(await client.loginWithGoogle(idToken));
  }, [
    client,
    getIdTokenClaims,
    googleClientId,
    loginWithPopup,
    passkeysAvailable,
    startSession,
  ]);

  const linkGoogle = useCallback(
    async (password: string) => {
      const version = client.authSessionVersion;
      let idToken: string | undefined;
      let attemptId: string | undefined;
      if (googleClientId) {
        const attempt = await client.nativeGoogleLinkOptions();
        if (version !== client.authSessionVersion) return;
        const result = await androidCredentials.getCredential({
          password: false,
          googleClientId,
          googleNonce: attempt.nonce,
          googleOnly: true,
        });
        if (result.type === "cancelled") return;
        if (result.type !== "google")
          throw new ApiError("Connexion Google indisponible.", 503);
        idToken = result.idToken;
        attemptId = attempt.attemptId;
      } else {
        await loginWithPopup({
          authorizationParams: { connection: "google-oauth2", prompt: "login" },
        });
        idToken = (await getIdTokenClaims())?.__raw;
      }
      if (version !== client.authSessionVersion) return;
      if (!idToken) throw new ApiError("Connexion Google annulée.", 400);
      const profile = await client.linkGoogle(password, idToken, attemptId);
      if (version !== client.authSessionVersion) return;
      setPlayer(profile);
      writeSessionPlayer(profile);
    },
    [client, getIdTokenClaims, googleClientId, loginWithPopup],
  );

  const logout = useCallback(() => {
    const finish = () => {
      endSession(isAndroidPush());
      if (storedPasswordAvailable || googleClientId || passkeysAvailable) {
        void androidCredentials.clearCredentialState().catch(() => undefined);
      }
      if (isAuth0Configured()) {
        void Promise.resolve(auth0Logout({ openUrl: false })).catch(
          () => undefined,
        );
      }
    };
    if (isAndroidPush())
      void disarmPush()
        .catch(() => undefined)
        .then(finish);
    else finish();
  }, [
    auth0Logout,
    endSession,
    googleClientId,
    passkeysAvailable,
    storedPasswordAvailable,
  ]);

  const refreshPlayer = useCallback(async () => {
    const profile = await client.getCurrentPlayer();
    setPlayer(profile);
    writeSessionPlayer(profile);
  }, [client]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      player,
      login,
      loginWithStoredPassword:
        storedPasswordAvailable || googleClientId || passkeysAvailable
          ? loginWithStoredPassword
          : undefined,
      androidCredentialSelector: Boolean(googleClientId) || passkeysAvailable,
      passkeysAvailable,
      passkeyOffer,
      dismissPasskeyOffer,
      register,
      loginWithGoogle,
      linkGoogle: googleAvailable ? linkGoogle : undefined,
      logout,
      refreshPlayer,
      googleAvailable,
    }),
    [
      status,
      player,
      login,
      loginWithStoredPassword,
      storedPasswordAvailable,
      googleClientId,
      passkeysAvailable,
      passkeyOffer,
      dismissPasskeyOffer,
      register,
      loginWithGoogle,
      linkGoogle,
      logout,
      refreshPlayer,
      googleAvailable,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export default AuthProvider;
