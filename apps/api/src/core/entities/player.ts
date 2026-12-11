/** Objectif sportif libre suivi par le Maître de Guilde (« Courir un marathon »…). */
export const COACH_GOAL_MAX_LENGTH = 200;

/** Objectif du Maître de Guilde : texte libre et date de course facultative (AAAA-MM-JJ). */
export interface CoachGoal {
  text: string | null;
  raceDate: string | null;
}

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

/**
 * Visibilité du compte pour les autres joueurs. Privé : hors amis (suivi réciproque),
 * le profil ne montre que son en-tête, sans statistiques ni abonnés et abonnements.
 */
export const ACCOUNT_VISIBILITIES = ['public', 'private'] as const;
export type AccountVisibility = (typeof ACCOUNT_VISIBILITIES)[number];

/**
 * Qui voit la carte des sorties du joueur (#120) : lui seul, ou aussi ses abonnés (amis
 * réciproques pour un compte privé, comme le fil). Cachée par défaut.
 */
export const TRACK_VISIBILITIES = ['owner', 'followers'] as const;
export type TrackVisibility = (typeof TRACK_VISIBILITIES)[number];
export const DEFAULT_TRACK_VISIBILITY: TrackVisibility = 'owner';

/**
 * Rayons proposés pour masquer le départ et l'arrivée aux abonnés (0 : rien de masqué). Un
 * parcours publié prend celui de la carte, 200 m au moins, ou 0 (#213). Même liste dans
 * `mobile-ionic/src/services/trackPrivacy.ts` et dans les contraintes `CHECK` de
 * `track_mask_meters` et `publish_mask_meters`.
 */
export const TRACK_MASK_METERS = [0, 50, 100, 200, 500, 1000] as const;
export type TrackMaskMeters = (typeof TRACK_MASK_METERS)[number];
export const DEFAULT_TRACK_MASK_METERS: TrackMaskMeters = 200;

/**
 * Réglage de la carte, pour toutes les sorties du joueur. La graine tire le décalage du
 * disque masqué (`trackPrivacy.ts`) : elle ne quitte jamais le serveur.
 */
export interface TrackPrivacy {
  visibility: TrackVisibility;
  maskMeters: TrackMaskMeters;
  seed: string;
}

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
  /** Visibilité du compte ; public si absente. */
  accountVisibility?: AccountVisibility;
  /** État de modération du compte ; 'active' par défaut. */
  accountStatus?: 'active' | 'suspended' | 'banned';
  /** Fin de suspension temporaire ; `null` hors suspension temporaire. */
  suspendedUntil?: Date | null;
  /** Note interne / motif de la dernière action de modération. */
  moderationNote?: string | null;
  /** Cadre d'avatar équipé (catalogue des récompenses) ; absent ou `null` : aucun. */
  equippedFrame?: string | null;
  /** Carte des sorties ; absente : cachée aux abonnés. */
  trackPrivacy?: TrackPrivacy;
  /**
   * « Vu » des conversations (#222) : montré à ses amis et vu chez eux, réciproque. Absent :
   * actif.
   */
  readReceipts?: boolean;
  /**
   * Version des sessions, signée dans chaque jeton : la réinitialisation du mot de passe
   * l'incrémente et ferme ainsi toutes les sessions ouvertes. Absente : 0.
   */
  sessionVersion?: number;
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
  | 'accountVisibility'
  | 'accountStatus'
  | 'suspendedUntil'
  | 'moderationNote'
  | 'equippedFrame'
  | 'trackPrivacy'
  | 'sessionVersion'
  | 'readReceipts'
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
  createdAt: Date;
  /** Moyens de connexion disponibles, pour l'écran Paramètres. */
  hasPassword: boolean;
  googleLinked: boolean;
  /** Chemin de la photo de profil (voir {@link avatarPath}), `null` sans photo. */
  avatarUrl: string | null;
  practicedSport: PracticedSport | null;
  accountVisibility: AccountVisibility;
  equippedFrame: string | null;
  /** Réglage de la carte des sorties, sans sa graine. */
  trackVisibility: TrackVisibility;
  trackMaskMeters: TrackMaskMeters;
  /** « Vu » des conversations ; jamais dans la vue publique. */
  readReceipts: boolean;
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
  /** Compte public ou privé (un compte privé n'est vu en entier que par ses amis). */
  accountVisibility?: AccountVisibility;
  /** Cadre d'avatar équipé, visible partout où l'avatar apparaît ; `null` : aucun. */
  equippedFrame?: string | null;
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
    createdAt: player.createdAt,
    hasPassword: player.passwordHash !== null,
    googleLinked: player.auth0Sub !== null,
    avatarUrl: avatarPath(player.id, player.avatarUpdatedAt),
    practicedSport: player.practicedSport ?? null,
    accountVisibility: player.accountVisibility ?? 'public',
    equippedFrame: player.equippedFrame ?? null,
    trackVisibility: player.trackPrivacy?.visibility ?? DEFAULT_TRACK_VISIBILITY,
    trackMaskMeters: player.trackPrivacy?.maskMeters ?? DEFAULT_TRACK_MASK_METERS,
    readReceipts: player.readReceipts ?? true,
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
    accountVisibility: player.accountVisibility ?? 'public',
    equippedFrame: player.equippedFrame ?? null,
  };
}

export function calculateLevel(totalExperience: number): { level: number; nextLevelExperience: number } {
  // 1000 XP per level
  const level = Math.floor(totalExperience / 1000) + 1;
  const nextLevelExperience = level * 1000;
  return { level, nextLevelExperience };
}

export interface AccountRestriction {
  code: 'ACCOUNT_SUSPENDED' | 'ACCOUNT_BANNED';
  error: string;
  suspendedUntil?: string | null;
}

/** Retourne le blocage actif d'un compte (banni ou suspendu non expiré), ou `null` s'il peut accéder à l'API. */
export function activeAccountRestriction(
  player: Pick<Player, 'accountStatus' | 'suspendedUntil'>,
  now: Date = new Date(),
): AccountRestriction | null {
  if (player.accountStatus === 'banned') {
    return {
      code: 'ACCOUNT_BANNED',
      error: 'Ce compte a été banni définitivement par la modération.',
    };
  }
  if (player.accountStatus === 'suspended') {
    if (!player.suspendedUntil || player.suspendedUntil.getTime() > now.getTime()) {
      const untilIso = player.suspendedUntil ? player.suspendedUntil.toISOString() : null;
      return {
        code: 'ACCOUNT_SUSPENDED',
        error: untilIso
          ? `Ce compte est temporairement suspendu jusqu'au ${untilIso}.`
          : 'Ce compte est temporairement suspendu par la modération.',
        suspendedUntil: untilIso,
      };
    }
  }
  return null;
}
