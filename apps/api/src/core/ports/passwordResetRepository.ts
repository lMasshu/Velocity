/** Demande de lien « Mot de passe oublié » : seule l'empreinte du jeton est stockée. */
export interface PasswordResetIssue {
  playerId: string;
  /** Empreinte SHA-256 (hexadécimal) du jeton envoyé par e-mail. */
  tokenHash: string;
  expiresAt: Date;
  now: Date;
  /** Début de la fenêtre où l'on compte les liens déjà envoyés à ce compte. */
  windowStart: Date;
  /** Nombre de liens permis dans cette fenêtre, ce lien compris. */
  maxPerWindow: number;
}

export interface PasswordResetRepository {
  /**
   * Enregistre un nouveau lien et rend inutilisables les liens encore valides du même compte :
   * seul le dernier lien envoyé fonctionne. Renvoie `false`, sans rien écrire, si le compte a
   * déjà reçu `maxPerWindow` liens depuis `windowStart`.
   */
  issue(request: PasswordResetIssue): Promise<boolean>;
  /** Compte visé par un lien ni expiré ni utilisé, ou `null`. */
  findPlayer(tokenHash: string, now: Date): Promise<string | null>;
  /**
   * Marque le lien comme utilisé, remplace le mot de passe et ferme les sessions ouvertes
   * (version de session incrémentée), le tout en une transaction. Les autres liens du compte
   * deviennent inutilisables. Renvoie le compte, ou `null` si le lien n'est plus valide ou si
   * le compte n'a pas de mot de passe (compte Google seul).
   */
  consume(tokenHash: string, passwordHash: string, now: Date): Promise<string | null>;
}

/** Envoie le lien de réinitialisation ; l'adresse du lien est construite par l'adaptateur. */
export interface PasswordResetMailer {
  sendResetLink(email: string, token: string): Promise<void>;
}
