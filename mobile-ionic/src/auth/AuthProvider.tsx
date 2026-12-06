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
  const googleAvailable = isAuth0Configured();
  const storedPasswordAvailable = canUseAndroidPasswords();

  const endSession = useCallback(
    (pushDisarmed = false) => {
      if (!pushDisarmed) void disarmPush().catch(() => undefined);
      clearSessionToken();
      client.setAuthToken(undefined);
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
      if (storedPasswordAvailable) {
        void androidCredentials
          .createPassword({ id: session.player.email, password: data.password })
          .catch(() => undefined);
      }
    },
    [client, startSession, storedPasswordAvailable],
  );

  const loginWithStoredPassword = useCallback(async () => {
    const result = await androidCredentials.getCredential();
    if (result.type !== "password") return result.type;
    startSession(await client.login(result.id, result.password));
    return "signedIn" as const;
  }, [client, startSession]);

  const loginWithGoogle = useCallback(async () => {
    if (!googleAvailable) {
      throw new ApiError(
        "La connexion Google n'est pas encore configurée.",
        503,
      );
    }
    await loginWithPopup({
      authorizationParams: { connection: "google-oauth2" },
    });
    const idToken = (await getIdTokenClaims())?.__raw;
    if (!idToken) throw new ApiError("Connexion Google annulée.", 401);
    startSession(await client.loginWithGoogle(idToken));
  }, [client, getIdTokenClaims, googleAvailable, loginWithPopup, startSession]);

  const logout = useCallback(() => {
    const finish = () => {
      endSession(isAndroidPush());
      if (storedPasswordAvailable) {
        void androidCredentials.clearCredentialState().catch(() => undefined);
      }
      if (googleAvailable) {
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
  }, [auth0Logout, endSession, googleAvailable, storedPasswordAvailable]);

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
      loginWithStoredPassword: storedPasswordAvailable
        ? loginWithStoredPassword
        : undefined,
      register,
      loginWithGoogle,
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
      register,
      loginWithGoogle,
      logout,
      refreshPlayer,
      googleAvailable,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export default AuthProvider;
