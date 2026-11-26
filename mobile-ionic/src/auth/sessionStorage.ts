import type { PlayerProfileDto } from "../services/apiClient";

const TOKEN_KEY = "stride_session_token";
const PLAYER_KEY = "stride_session_player";

export function readSessionPlayer(): PlayerProfileDto | null {
  try {
    const raw = localStorage.getItem(PLAYER_KEY);
    return raw ? (JSON.parse(raw) as PlayerProfileDto) : null;
  } catch {
    return null;
  }
}

export function writeSessionPlayer(player: PlayerProfileDto): void {
  try {
    localStorage.setItem(PLAYER_KEY, JSON.stringify(player));
  } catch {
    // Sans stockage, le profil reste disponible pendant cette session.
  }
}

/**
 * Persistance du jeton de session. Le WebView Capacitor conserve le localStorage
 * entre deux lancements ; toutes les opérations tolèrent un stockage indisponible.
 */
export function readSessionToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function writeSessionToken(token: string): void {
  try {
    if (localStorage.getItem(TOKEN_KEY) !== token)
      localStorage.removeItem(PLAYER_KEY);
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Stockage bloqué : la session ne durera que le temps de l'ouverture de l'appli.
  }
}

export function clearSessionToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(PLAYER_KEY);
  } catch {
    // Rien à effacer.
  }
}
