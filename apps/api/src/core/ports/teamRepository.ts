import type { ActivityType } from '../entities/activity.js';
import type { AvatarImage, StoredAvatar } from './avatarRepository.js';
import type { PublicPlayer } from '../entities/player.js';
import type { Team, TeamRole, TeamSportSchedule, TeamWeek } from '../entities/team.js';
import type { SocialProfileDetails } from './socialRepository.js';

/** Appartenance d'un joueur : son équipe (toujours ouverte), son rôle et sa date d'arrivée. */
export interface TeamMembership {
  team: Team;
  role: TeamRole;
  joinedAt: Date;
}

/** Suivis entre le lecteur et un autre joueur (`following` : le lecteur le suit). */
export type FollowRelation = Pick<SocialProfileDetails, 'following' | 'followsMe'>;

/** Membre de l'équipe du lecteur, tel que celui-ci le voit. */
export interface TeamMemberView {
  player: PublicPlayer;
  role: TeamRole;
  joinedAt: Date;
  /** Suivis entre le lecteur et ce membre : décide `canSeeTeamDistance` pour un compte privé. */
  relation: FollowRelation;
}

/** Distance d'un joueur au classement hebdomadaire, sur le sport de la semaine. */
export interface TeamWeekDistance {
  playerId: string;
  distanceMeters: number;
  activityCount: number;
}

/** Équipe vue de l'extérieur : recherche d'un adversaire, invitation reçue. */
export interface TeamSummary {
  id: string;
  name: string;
  /** Chemin versionné de la photo, ou `null`. */
  avatarUrl: string | null;
  /** Membres non sanctionnés, ceux que compte le plafond de `TEAM_MAX_MEMBERS`. */
  memberCount: number;
  /** Sport de la semaine en cours. */
  sport: ActivityType;
}

/** Profil d'équipe consulté depuis la découverte ou un duel : aucune donnée de membre. */
export interface TeamProfileView {
  id: string;
  name: string;
  avatarUrl: string | null;
  createdAt: Date;
  memberCount: number;
  sport: ActivityType;
}

/**
 * Points d'équipe d'une équipe (#199) : total de ses duels, rang dans le classement général
 * et duel ouvert en cours (un seul à la fois).
 */
export interface TeamStanding {
  points: number;
  /**
   * Rang de compétition (1, 2, 2, 4) parmi les équipes non fermées, par points décroissants ;
   * `null` pour une équipe fermée.
   */
  rank: number | null;
  /**
   * Duel non échu qui engage l'équipe (`preparing`, `active`, ou `proposed` par elle ; une
   * proposition reçue ne compte pas) : impossible d'en proposer un autre.
   */
  hasOpenDuel: boolean;
}

/** Ligne du classement général des équipes. */
export interface TeamRankingEntry {
  rank: number;
  team: TeamSummary;
  points: number;
  wins: number;
  draws: number;
  losses: number;
}

/** Refus d'une modification identité lorsque le délai du champ n'est pas écoulé. */
export interface TeamProfileCooldownRefusal {
  refusal: 'name-cooldown' | 'avatar-cooldown';
  availableAt: Date;
}

export type TeamProfileChangeResult = Team | CaptainRefusal | TeamProfileCooldownRefusal;

/** Invitation en attente reçue par le joueur. */
export interface ReceivedTeamInvitation {
  id: string;
  createdAt: Date;
  team: TeamSummary;
  /** Auteur de l'invitation (capitaine au moment de l'envoi), visible du joueur invité. */
  inviter: PublicPlayer;
}

/** Invitation en attente envoyée par l'équipe du capitaine. */
export interface SentTeamInvitation {
  id: string;
  createdAt: Date;
  /** Joueur invité. */
  player: PublicPlayer;
}

export interface NewTeam {
  captainId: string;
  /** Nom déjà normalisé par `normalizeTeamName`. */
  name: string;
  /** Sport de la semaine en cours, choisi à la création. */
  sport: ActivityType;
  /** `teamWeek(at)` : le sport vaut dès `week.start`. */
  week: TeamWeek;
  at: Date;
}

/** Refus des actions du capitaine, revérifiés sous le verrou de l'équipe. */
export type CaptainRefusal = 'no-team' | 'not-captain';

export interface TeamInvitationRequest {
  captainId: string;
  inviteeId: string;
  at: Date;
}

/** Invitation créée, avec le nom de l'équipe pour la notification `team_invitation`. */
export interface CreatedTeamInvitation {
  invitation: SentTeamInvitation;
  teamName: string;
}

export type TeamInvitationRefusal =
  | CaptainRefusal
  | 'already-member'
  | 'team-full'
  | 'already-invited'
  | 'too-many-invitations';

/** Réponse du joueur invité à une invitation. */
export interface TeamInvitationAnswer {
  inviteeId: string;
  invitationId: string;
  /** `hiddenPlayerIds(inviteeId)` : l'invitation d'un auteur caché est introuvable. */
  hiddenIds: readonly string[];
  at: Date;
}

export interface TeamCaptainAction {
  captainId: string;
  at: Date;
}

export interface TeamSportChoice extends TeamCaptainAction {
  sport: ActivityType;
  /** `teamWeek(at)` : le choix vaut à partir de `week.end`, le lundi suivant. */
  week: TeamWeek;
}

/**
 * Équipes, invitations, sport de la semaine et classement hebdomadaire (#150). L'équipe est
 * toujours déterminée par l'appartenance du joueur authentifié : aucune méthode ne lit une
 * équipe pour quelqu'un qui n'en est pas membre, hors recherche d'adversaire et invitations.
 *
 * Garanties attendues de l'implémentation PostgreSQL :
 * - Une seule appartenance : clé primaire `team_members.player_id`, insertion par
 *   `INSERT … ON CONFLICT (player_id) DO NOTHING RETURNING`. Ne jamais attraper l'erreur 23505
 *   pour la traduire : elle annule toute la transaction.
 * - Toute écriture sur une équipe est une transaction qui commence par
 *   `SELECT … FROM teams WHERE id = $1 FOR UPDATE`, puis relit sous ce verrou ce qu'elle
 *   vérifie (appartenance, rôle, invitation, plafonds) : deux acceptations pour la dernière
 *   place, un départ et un transfert simultanés ou une fermeture se sérialisent.
 * - Ordre des verrous, partagé avec `IDuelRepository` : équipes (par `id` croissant), puis
 *   invitations, puis duels (par `id` croissant), puis participants. Jamais de verrou sur
 *   `players` : les sorties et les défis du jour les verrouillent dans leur propre ordre.
 * - Un seul capitaine : index unique partiel ; un transfert rétrograde l'ancien capitaine
 *   AVANT de promouvoir le nouveau.
 * - Compte restreint (banni, ou suspendu sans fin ou jusqu'à une date future) : filtré en SQL
 *   par `visibleAccountSql`, ou `restrictedAccountSql` dans un `NOT EXISTS`, avant toute
 *   limite ; rien n'est supprimé, tout revient à la levée de la sanction.
 * - Joueurs lus par `PUBLIC_COLUMNS` et `toPublicPlayer` ; les routes appliquent leur liste
 *   blanche. Identifiants vérifiés par `isUuid` avant toute requête (erreur 22P02).
 * - `team_weekly_sports.effective_week` est un DATE : écrire
 *   `($n::timestamptz AT TIME ZONE 'UTC')::date` et relire
 *   `effective_week::timestamp AT TIME ZONE 'UTC'`, car node-postgres convertit un DATE en
 *   minuit du fuseau du serveur.
 *
 * L'implémentation en mémoire sérialise ses écritures (file de promesses, comme
 * `InMemoryActivityRepository`) pour que les tests HTTP concurrents se comportent comme
 * PostgreSQL ; elle partage ses données avec le dépôt des duels en mémoire.
 */
export interface ITeamRepository {
  /** Équipe actuelle du joueur, son rôle et sa date d'arrivée ; `null` sans équipe. */
  findMembership(playerId: string): Promise<TeamMembership | null>;

  /** Profil d'une équipe visible selon les mêmes règles de blocage que la découverte. */
  findPublicProfile(
    teamId: string,
    viewerId: string,
    hiddenIds: readonly string[],
    weekStart: Date,
  ): Promise<TeamProfileView | null>;

  /** Photo d'une équipe visible selon les mêmes règles de blocage ; `null` si absente/introuvable. */
  findPublicAvatar(
    teamId: string,
    viewerId: string,
    hiddenIds: readonly string[],
  ): Promise<StoredAvatar | null>;

  /**
   * Renomme l'équipe du capitaine. Sous le verrou de l'équipe, revérifie son rôle et le délai :
   * un nom identique est un succès sans consommer le délai.
   */
  renameTeam(
    request: TeamCaptainAction & { name: string },
  ): Promise<TeamProfileChangeResult>;

  /** Remplace la photo sous le verrou du capitaine et du délai de photo. */
  saveTeamAvatar(
    request: TeamCaptainAction & { image: AvatarImage },
  ): Promise<TeamProfileChangeResult>;

  /** Retire la photo sous le verrou du capitaine ; le retrait consomme le délai de photo. */
  removeTeamAvatar(request: TeamCaptainAction): Promise<TeamProfileChangeResult>;

  /**
   * Membres de l'équipe du lecteur qu'il peut voir : lui-même, puis les autres membres sauf
   * comptes restreints et `hiddenIds` (blocages dans un sens ou l'autre). Capitaine en tête,
   * puis `lower(username)`, puis `id`. Vide si le lecteur n'a pas d'équipe. Une seule requête :
   * l'équipe vient de la jointure sur l'appartenance du lecteur, sans contrôle séparé. Aucune
   * distance n'est lue ici.
   */
  listVisibleMembers(viewerId: string, hiddenIds: readonly string[]): Promise<TeamMemberView[]>;

  /**
   * Sport de la semaine qui commence à `weekStart` : la dernière ligne dont la semaine d'effet
   * est commencée (la création en écrit toujours une). `next` : la première ligne après.
   */
  sportSchedule(teamId: string, weekStart: Date): Promise<TeamSportSchedule>;

  /**
   * Distance et nombre de sorties de `sport` commencées dans `[week.start, week.end[` (sorties
   * simulées comprises), pour ces joueurs seulement : une entrée par identifiant, 0 sans sortie,
   * ordre quelconque. `SUM(distance_meters)` revient en chaîne (bigint) : convertir par
   * `Number()`. N'y passer que les membres dont `canSeeTeamDistance` montre la distance au
   * lecteur : une distance privée n'est jamais lue pour lui. En mémoire : `isTeamWeekActivity`
   * et `storedDistanceMeters` sur chaque sortie.
   */
  weeklyDistances(
    playerIds: readonly string[],
    sport: ActivityType,
    week: TeamWeek,
  ): Promise<TeamWeekDistance[]>;

  /**
   * Invitations en attente reçues par le joueur, `created_at DESC, id DESC`, `limit` au plus.
   * Écartées avant la limite : équipe fermée, auteur restreint ou dans `hiddenIds`. Le sport
   * de l'équipe est celui de la semaine `weekStart`. Ne dépend d'aucune notification.
   */
  listReceivedInvitations(
    inviteeId: string,
    hiddenIds: readonly string[],
    weekStart: Date,
    limit: number,
  ): Promise<ReceivedTeamInvitation[]>;

  /**
   * Invitations en attente de l'équipe, `created_at DESC, id DESC`, `limit` au plus, sauf
   * invités restreints ou dans `hiddenIds` (filtre avant la limite).
   */
  listSentInvitations(
    teamId: string,
    hiddenIds: readonly string[],
    limit: number,
  ): Promise<SentTeamInvitation[]>;

  /**
   * Équipes ouvertes dont le nom contient `query` (casse ignorée, `\`, `%` et `_` échappés
   * comme le fait `likePattern` dans `pgSocialRepo.ts`), sauf celle du lecteur et toute équipe
   * dont un membre actuel a un blocage, dans un sens ou l'autre, avec un membre actuel de
   * l'équipe du lecteur. Par effectif décroissant si demandé, puis `lower(name)` et `id`.
   * Les filtres et le tri précèdent la pagination.
   * Vide si le lecteur n'a pas d'équipe. Le sport est celui de la semaine `weekStart`.
   */
  searchOpponents(
    viewerId: string,
    query: string,
    weekStart: Date,
    limit: number,
    sort?: 'name' | 'members',
    offset?: number,
  ): Promise<TeamSummary[]>;

  /**
   * Points, rang et duel ouvert de l'équipe `teamId` à `at` (#199). Points : somme de ses
   * lignes `team_duel_points`. Rang : 1 + nombre d'équipes non fermées qui ont plus de points,
   * sans tenir compte des blocages (le même pour tout le monde). Duel ouvert : un duel
   * enregistré `proposed`, `preparing` ou `active`, sauf une proposition ou une préparation
   * échue à `at` (la prochaine proposition l'annule).
   */
  standing(teamId: string, at: Date): Promise<TeamStanding>;

  /**
   * Classement général des équipes (#199) : équipes non fermées, par points décroissants, puis
   * par date du dernier gain de points (la première arrivée au total devant, une équipe sans
   * duel clos derrière), puis `id`. Rang de compétition par points, calculé sur toutes les
   * équipes non fermées (le même que `standing`). Les équipes cachées au lecteur (mêmes règles
   * de blocage que `findPublicProfile`) sont écartées avant la limite, sans changer les rangs
   * des autres. Victoires, nuls et défaites : duels qui ont rapporté des points.
   */
  rankTeams(query: {
    viewerId: string;
    hiddenIds: readonly string[];
    weekStart: Date;
    limit: number;
  }): Promise<TeamRankingEntry[]>;

  /**
   * Crée l'équipe, son capitaine et le sport de la semaine en cours, en une transaction :
   * INSERT `teams`, INSERT `team_members` (rôle `captain`) `ON CONFLICT (player_id) DO NOTHING
   * RETURNING` (aucune ligne : ROLLBACK et `'already-in-team'`), puis INSERT
   * `team_weekly_sports` pour `week.start`. Les invitations reçues du joueur restent en attente.
   */
  create(team: NewTeam): Promise<TeamMembership | 'already-in-team'>;

  /**
   * Invitation par le capitaine. Le service a déjà vérifié la cible (existante, non
   * sanctionnée, aucun blocage avec le capitaine, règle des comptes privés). Sous le verrou de
   * l'équipe du capitaine, dans cet ordre : `'no-team'`, `'not-captain'`, `'already-member'`
   * (la cible est membre de cette équipe), `'team-full'` (`TEAM_MAX_MEMBERS` membres non
   * sanctionnés), `'already-invited'` (invitation en attente pour cette cible),
   * `'too-many-invitations'` (`TEAM_MAX_PENDING_INVITATIONS` invitations en attente, toutes
   * comptées). Une cible membre d'une autre équipe peut être invitée : son acceptation
   * échouera tant qu'elle n'aura pas quitté son équipe.
   */
  invite(request: TeamInvitationRequest): Promise<CreatedTeamInvitation | TeamInvitationRefusal>;

  /**
   * Annule une invitation en attente de l'équipe du capitaine (`cancelled`, `responded_at`).
   * Sous le verrou de l'équipe : `'no-team'`, `'not-captain'`, puis `'not-found'` si
   * l'invitation n'est pas une invitation en attente de cette équipe.
   */
  cancelInvitation(
    request: TeamCaptainAction & { invitationId: string },
  ): Promise<'cancelled' | CaptainRefusal | 'not-found'>;

  /**
   * Acceptation : une transaction qui verrouille l'équipe, relit l'invitation, insère le
   * membre et annule les autres invitations en attente du joueur. Dans cet ordre :
   * `'not-found'` (inconnue ou adressée à un autre), `'already-in-team'` (déjà membre d'une
   * équipe, lu dans le même instantané que l'invitation : l'acceptation simultanée qui l'a
   * emporté a aussi annulé celle-ci ; y compris quand l'insertion `ON CONFLICT` ne renvoie
   * rien : ROLLBACK), `'not-found'` (plus en attente, équipe fermée, auteur restreint ou dans
   * `hiddenIds` : le même filtre que la boîte de réception), `'team-full'`
   * (`TEAM_MAX_MEMBERS` membres non sanctionnés). Renvoie la nouvelle appartenance, rôle
   * `member`.
   */
  acceptInvitation(
    answer: TeamInvitationAnswer,
  ): Promise<TeamMembership | 'not-found' | 'already-in-team' | 'team-full'>;

  /**
   * Refus (`declined`, `responded_at`), par une mise à jour conditionnelle sur
   * `status = 'pending'` : `'not-found'` avec le même filtre que l'acceptation.
   */
  declineInvitation(answer: TeamInvitationAnswer): Promise<'declined' | 'not-found'>;

  /**
   * Transmet le rôle à un membre actuel non sanctionné (le service a écarté soi-même et les
   * joueurs cachés au capitaine). Sous le verrou de l'équipe : `'no-team'`, `'not-captain'`,
   * `'not-member'`, puis rétrograde le capitaine avant de promouvoir le nouveau.
   */
  transferCaptaincy(
    request: TeamCaptainAction & { newCaptainId: string },
  ): Promise<'transferred' | CaptainRefusal | 'not-member'>;

  /**
   * Retire un membre actuel non sanctionné (jamais le capitaine lui-même, refusé avant par le
   * service). Sous le verrou de l'équipe : `'no-team'`, `'not-captain'`, `'not-member'`. Dans
   * la même transaction, supprime ses sélections (et donc ses confirmations) dans les duels
   * `proposed` ou `preparing` de l'équipe, verrouillés par `id` croissant. Un duel `active`
   * garde sa liste figée.
   */
  removeMember(
    request: TeamCaptainAction & { memberId: string },
  ): Promise<'removed' | CaptainRefusal | 'not-member'>;

  /**
   * Départ du joueur, sous le verrou de son équipe (appartenance relue après le verrou :
   * `'no-team'` sinon). Dans la même transaction :
   * - ses sélections dans les duels `proposed` ou `preparing` de l'équipe sont supprimées ;
   * - s'il était capitaine, le rôle passe au membre non sanctionné le plus ancien, sinon au
   *   plus ancien (`ORDER BY restreint, joined_at, player_id`) ;
   * - s'il était le dernier membre : `closed_at = at`, invitations en attente annulées,
   *   duels `proposed` ou `preparing` de l'équipe annulés (`finished_at = LEAST(pending_until,
   *   at)` : un duel hors délai garde son échéance comme heure de fin, celle qu'il présentait
   *   déjà), et `'closed'`. Une équipe fermée n'est jamais rouverte.
   */
  leave(request: { playerId: string; at: Date }): Promise<'left' | 'closed' | 'no-team'>;

  /**
   * Programme le sport à partir de `week.end`. Sous le verrou de l'équipe : `'no-team'`,
   * `'not-captain'`. Si `sport` est celui de la semaine en cours, supprime le changement
   * programmé ; sinon remplace celui de `week.end` (`ON CONFLICT (team_id, effective_week)
   * DO UPDATE` : plusieurs changements dans la semaine gardent le dernier). Renvoie le
   * programme obtenu.
   */
  scheduleSport(choice: TeamSportChoice): Promise<TeamSportSchedule | CaptainRefusal>;
}
