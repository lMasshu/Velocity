export type CoachGoal =
  | 'casual'
  | 'active'
  | '5k'
  | '10k'
  | 'half-marathon'
  | 'marathon';

/**
 * Sport pratiqué que le joueur affiche sur son profil. Liste plus large que les sports
 * enregistrables : triathlon, biathlon… décrivent le joueur sans être enregistrés.
 */
export const PRACTICED_SPORTS = [
  'run',
  'trail',
  'ultra-trail',
  'bike',
  'mtb',
  'walk',
  'nordic-walking',
  'hike',
  'swim',
  'triathlon',
  'duathlon',
  'biathlon',
  'cross-country-ski',
  'orienteering',
] as const;
export type PracticedSport = (typeof PRACTICED_SPORTS)[number];

/** Joueur = compte utilisateur. Contient des données sensibles : ne jamais le renvoyer tel quel. */
export interface Player {
  id: string;
  username: string;
  /** Identifiant de connexion, stocké en minuscules. */
  email: string;
  /** Hash scrypt du mot de passe ; `null` pour un compte créé uniquement via Google. */
  passwordHash: string | null;
  /** Identifiant Auth0 (connexion Google) ; `null` si jamais lié. */
  auth0Sub: string | null;
  level: number;
  experience: number;
  coachEnabled: boolean;
  coachGoal: CoachGoal;
  createdAt: Date;
  /** Date du dernier changement de photo de profil ; absent ou `null` sans photo. */
  avatarUpdatedAt?: Date | null;
  /** Sport pratiqué affiché sur le profil ; absent ou `null` si non renseigné. */
  practicedSport?: PracticedSport | null;
}

/** Données nécessaires à la création d'un compte (l'identifiant est généré par le dépôt). */
export type NewPlayer = Omit<
  Player,
  | 'id'
  | 'level'
  | 'experience'
  | 'createdAt'
  | 'coachEnabled'
  | 'coachGoal'
  | 'avatarUpdatedAt'
  | 'practicedSport'
> & {
  coachEnabled?: boolean;
  coachGoal?: CoachGoal;
};

/** Vue renvoyée au propriétaire du compte. */
export interface PlayerProfile {
  id: string;
  username: string;
  email: string;
  level: number;
  experience: number;
  coachEnabled: boolean;
  coachGoal: CoachGoal;
  createdAt: Date;
  /** Moyens de connexion disponibles, pour l'écran Paramètres. */
  hasPassword: boolean;
  googleLinked: boolean;
  /** Chemin de la photo de profil (voir {@link avatarPath}), `null` sans photo. */
  avatarUrl: string | null;
  practicedSport: PracticedSport | null;
}

/** Vue publique (consultée par d'autres joueurs) : sans e-mail ni secrets. */
export interface PublicPlayer {
  id: string;
  username: string;
  level: number;
  experience: number;
  createdAt: Date;
  /** Chemin de la photo de profil (voir {@link avatarPath}) ; absent ou `null` sans photo. */
  avatarUrl?: string | null;
  /** Sport pratiqué, visible des autres joueurs ; `null` si non renseigné. */
  practicedSport?: PracticedSport | null;
}

/**
 * Chemin public de la photo d'un joueur. La version change à chaque nouvelle photo :
 * le navigateur peut la garder en cache sans jamais afficher l'ancienne.
 */
export function avatarPath(playerId: string, updatedAt: Date | null | undefined): string | null {
  if (!updatedAt) return null;
  return `/api/players/${playerId}/avatar?v=${updatedAt.getTime()}`;
}

export function toPlayerProfile(player: Player): PlayerProfile {
  return {
    id: player.id,
    username: player.username,
    email: player.email,
    level: player.level,
    experience: player.experience,
    coachEnabled: player.coachEnabled ?? false,
    coachGoal: player.coachGoal ?? 'casual',
    createdAt: player.createdAt,
    hasPassword: player.passwordHash !== null,
    googleLinked: player.auth0Sub !== null,
    avatarUrl: avatarPath(player.id, player.avatarUpdatedAt),
    practicedSport: player.practicedSport ?? null,
  };
}

export function toPublicPlayer(player: Player): PublicPlayer {
  return {
    id: player.id,
    username: player.username,
    level: player.level,
    experience: player.experience,
    createdAt: player.createdAt,
    avatarUrl: avatarPath(player.id, player.avatarUpdatedAt),
    practicedSport: player.practicedSport ?? null,
  };
}

export function calculateLevel(totalExperience: number): { level: number; nextLevelExperience: number } {
  // 1000 XP per level
  const level = Math.floor(totalExperience / 1000) + 1;
  const nextLevelExperience = level * 1000;
  return { level, nextLevelExperience };
}
