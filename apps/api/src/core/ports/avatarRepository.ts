/** Formats acceptés pour une photo de profil (pas de SVG : il peut contenir du script). */
export type AvatarMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface AvatarImage {
  bytes: Buffer;
  mime: AvatarMime;
}

export interface StoredAvatar extends AvatarImage {
  updatedAt: Date;
}

export interface IAvatarRepository {
  /** Enregistre (ou remplace) la photo du joueur ; renvoie la date du changement. */
  save(playerId: string, image: AvatarImage): Promise<Date>;
  /** Retire la photo du joueur (sans effet s'il n'en a pas). */
  remove(playerId: string): Promise<void>;
  /**
   * Photo publique du joueur ; `null` sans photo, et pour un compte restreint (banni, ou
   * suspendu sans fin ou jusqu'à une date future, voir `activeAccountRestriction`).
   */
  find(playerId: string): Promise<StoredAvatar | null>;
}
