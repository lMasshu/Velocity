/** Page ouverte par le lien de l'e-mail (`PASSWORD_RESET_PATH` de l'API). */
export const PASSWORD_RESET_PATH = "/reinitialiser-mot-de-passe";

const TOKEN_HASH = /^#jeton=([A-Za-z0-9_-]{43})$/;

/** Jeton du lien de réinitialisation, lu dans le fragment, ou `null` hors de cette page. */
export function readPasswordResetToken(
  location: Pick<Location, "pathname" | "hash"> = window.location,
): string | null {
  if (location.pathname !== PASSWORD_RESET_PATH) return null;
  return TOKEN_HASH.exec(location.hash)?.[1] ?? null;
}

export function isPasswordResetPage(
  location: Pick<Location, "pathname"> = window.location,
): boolean {
  return location.pathname === PASSWORD_RESET_PATH;
}

/** Retire le jeton de l'adresse et de l'historique : il ne sert qu'une fois. */
export function leavePasswordResetPage(): void {
  if (isPasswordResetPage()) window.history.replaceState(null, "", "/");
}
