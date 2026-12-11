import type { ActivityType } from '../entities/activity.js';
import type { Duel, DuelParticipant, DuelSchedule, DuelSide } from '../entities/duel.js';
import type { PublicPlayer } from '../entities/player.js';
import type { TeamRole } from '../entities/team.js';

/** Équipe d'un duel : son nom reste lisible après sa fermeture. */
export interface DuelTeam {
  id: string;
  name: string;
  /** Chemin versionné de la photo publique de l'équipe (`teamAvatarPath`) ; `null` sans photo. */
  avatarUrl: string | null;
}

/** Effectifs d'un côté : joueurs sélectionnés, dont confirmés. */
export interface DuelSideCounts {
  selected: number;
  confirmed: number;
}

/** Distances d'un duel : calculées pendant `active`, figées après la clôture. */
export interface DuelDistances {
  challenger: number;
  challenged: number;
  /** Contribution du lecteur s'il est participant confirmé ; `null` sinon. */
  viewer: number | null;
}

/** Duel vu par un lecteur autorisé (membre actuel d'une des deux équipes, ou participant). */
export interface DuelReading {
  duel: Duel;
  teams: Record<DuelSide, DuelTeam>;
  /**
   * Côté du lecteur : celui de sa participation s'il en a une (un participant qui a changé
   * d'équipe reste de son côté d'origine), sinon celui de son équipe actuelle.
   */
  viewerSide: DuelSide;
  /** Rôle actuel du lecteur dans l'équipe de son côté ; `null` s'il n'en est plus membre. */
  viewerRole: TeamRole | null;
  /** Participation du lecteur ; `null` s'il n'est pas sélectionné. */
  viewerParticipant: DuelParticipant | null;
  counts: Record<DuelSide, DuelSideCounts>;
  /**
   * `active` (en cours ou en synchronisation) : calculées par la constante SQL d'éligibilité ;
   * `closed` : valeurs figées de `duels` et `duel_participants` ; sinon `null`.
   */
  distances: DuelDistances | null;
}

/** Joueur d'une sélection (du côté du lecteur, ou de l'adversaire). */
export interface DuelLineupEntry {
  player: PublicPlayer;
  confirmedAt: Date | null;
}

/** Détail d'un duel : la lecture, plus la sélection de son côté. */
export interface DuelDetailReading extends DuelReading {
  /**
   * Sélection du côté du lecteur s'il est membre actuel de l'équipe de ce côté, sinon `null`.
   * Comptes restreints et `hiddenIds` écartés ; `lower(username)` puis `id`. Jamais la liste
   * adverse.
   */
  lineup: DuelLineupEntry[] | null;
  /**
   * Sélection adverse, aux mêmes conditions et avec les mêmes filtres que `lineup`. La route
   * remplace un compte privé par un alias propre au duel (`duelParticipantAlias`) et ne renvoie
   * jamais les distances adverses.
   */
  opponentLineup: DuelLineupEntry[] | null;
}

export interface DuelProposal {
  captainId: string;
  opponentTeamId: string;
  sport: ActivityType;
  participantCount: number;
  /** `hiddenPlayerIds(captainId)` : ils ne comptent pas parmi ses membres visibles. */
  hiddenIds: readonly string[];
  at: Date;
  /** `proposalDeadline(at)`. */
  pendingUntil: Date;
}

/** Duel proposé, avec ce qu'il faut pour la notification `duel_received`. */
export interface ProposedDuel {
  duelId: string;
  /** Nom de l'équipe qui défie. */
  challengerTeamName: string;
  /** Capitaine actuel de l'équipe défiée, destinataire de la notification. */
  challengedCaptainId: string;
}

export type DuelProposalRefusal =
  | 'no-team'
  | 'not-captain'
  | 'opponent-not-found'
  | 'not-enough-members'
  /**
   * L'équipe du capitaine est déjà engagée (un seul duel à la fois par équipe, #199), ou la
   * paire a déjà un duel ouvert.
   */
  | 'team-duel-open'
  /** L'équipe défiée est déjà engagée ; les propositions qu'elle a reçues ne comptent pas. */
  | 'opponent-duel-open';

export interface DuelAnswer {
  captainId: string;
  duelId: string;
  accept: boolean;
  /** `hiddenPlayerIds(captainId)`, pour compter ses membres visibles. */
  hiddenIds: readonly string[];
  at: Date;
  /** `preparationDeadline(at)` : nouvelle échéance en cas d'acceptation. */
  pendingUntil: Date;
}

export type DuelAnswerRefusal =
  | 'not-found'
  | 'not-captain'
  | 'not-proposed'
  | 'opponent-not-found'
  | 'not-enough-members'
  /** À l'acceptation : l'équipe défiée a déjà un duel en préparation ou en cours (#199). */
  | 'team-duel-open';

export interface DuelSelection {
  captainId: string;
  duelId: string;
  /** Sélection complète de son côté, sans doublon (vérifié par la route). */
  playerIds: readonly string[];
  /** `hiddenPlayerIds(captainId)` : un joueur caché au capitaine ne peut pas être sélectionné. */
  hiddenIds: readonly string[];
  at: Date;
}

/** Sélection remplacée, avec ce qu'il faut pour les notifications `duel_selected`. */
export interface DuelSelectionChange {
  /** Joueurs qui n'étaient pas sélectionnés avant cette requête. */
  addedPlayerIds: string[];
  /** Nom de l'équipe adverse, vue des joueurs sélectionnés. */
  opponentTeamName: string;
}

export type DuelSelectionRefusal =
  | 'not-found'
  | 'not-captain'
  | 'not-preparing'
  | 'too-many'
  | 'player-not-found';

export interface DuelPlayerRequest {
  playerId: string;
  duelId: string;
  at: Date;
}

export interface DuelConfirmation extends DuelPlayerRequest {
  /** `duelSchedule(at)`, appliqué si cette confirmation complète les deux côtés. */
  schedule: DuelSchedule;
}

export type DuelConfirmationRefusal = 'not-found' | 'not-preparing' | 'not-selected';

export interface DuelCaptainRequest {
  captainId: string;
  duelId: string;
  at: Date;
}

export type DuelCancelRefusal = 'not-found' | 'not-captain' | 'not-cancellable';

/** Duels réglés par un passage de `settle`. */
export interface DuelSettlement {
  /** Réponse ou confirmations hors délai : `cancelled`, `finished_at = pending_until`. */
  cancelledIds: string[];
  /** Contributions, totaux et issue figés, `closed`, notification `duel_closed` envoyée. */
  closedIds: string[];
}

/**
 * Duels entre équipes (#150).
 *
 * Accès : un duel n'existe que pour les membres actuels de ses deux équipes et pour ses
 * participants. Pour tout autre joueur, chaque méthode répond comme pour un identifiant
 * inconnu (`null` ou `'not-found'`) : la route renvoie le même 404.
 *
 * Statuts : `at` vient de l'horloge Node (comme le `created_at` des sorties), jamais de
 * `now()`. `proposed` et `preparing` ne valent que si `pending_until > at` : au-delà, le duel
 * est présenté annulé (`deriveDuelState`) et toute action répond comme pour un duel terminé.
 *
 * Garanties attendues de l'implémentation PostgreSQL :
 * - Chaque écriture est une transaction qui verrouille d'abord les deux équipes
 *   (`SELECT … FROM teams WHERE id IN ($1, $2) ORDER BY id FOR UPDATE`), puis le duel
 *   (`SELECT … FROM duels WHERE id = $1 FOR UPDATE`), puis relit ce qu'elle vérifie. C'est
 *   l'ordre de `ITeamRepository` (équipes, puis duels par `id` croissant) : un départ, un
 *   retrait ou une fermeture d'équipe ne croise jamais une sélection ou une confirmation.
 *   Jamais de verrou sur `players`.
 * - Membres visibles d'un capitaine : membres actuels de son équipe, non restreints
 *   (`visibleAccountSql`) et hors `hiddenIds`, lui compris (la liste de `GET /api/teams/me`).
 * - Blocage entre deux équipes : un membre actuel de l'une et un membre actuel de l'autre
 *   ont une ligne `player_blocks`, dans un sens ou dans l'autre.
 * - Score : UNE constante SQL partagée par la lecture et la clôture, miroir de
 *   `isDuelEligible` (`d` duels, `p` duel_participants, `a` activities) :
 *   `a.player_id = p.player_id AND p.duel_id = d.id AND p.confirmed_at IS NOT NULL
 *    AND a.activity_type = d.sport AND a.started_at >= d.starts_at
 *    AND a.started_at < d.competition_ends_at AND a.created_at < d.sync_ends_at
 *    AND NOT a.is_simulated`,
 *   sommée par `COALESCE(SUM(a.distance_meters), 0)::integer`. Une sortie rejouée est la même
 *   ligne (`clientActivityId`) : elle ne compte qu'une fois. Jamais de compteur incrémenté par
 *   `POST /api/activities`. En mémoire : `scoreDuel`, qui arrondit chaque sortie comme l'INSERT
 *   PostgreSQL (`storedDistanceMeters`).
 * - Un seul duel engagé par équipe (#199) : `preparing`, `active`, ou `proposed` par elle. Une
 *   proposition reçue n'engage pas : l'équipe défiée peut en recevoir plusieurs tant qu'elle
 *   n'en accepte aucune ; l'acceptation annule les autres propositions en attente des deux
 *   équipes. Vérifié sous les verrous des deux équipes : toute écriture sur un duel prend le
 *   verrou de ses deux équipes, donc deux propositions ou réponses simultanées ne peuvent pas
 *   engager une équipe deux fois ; l'index unique partiel par paire reste le filet de sécurité.
 *   Des duels ouverts avant cette règle restent valables jusqu'à leur fin.
 * - Points d'équipe (#199) : un duel démarré par `confirm` est marqué `awards_points` ; sa
 *   clôture inscrit les points des deux côtés (`duelPoints`) dans `team_duel_points`, dans la
 *   même transaction, `ON CONFLICT DO NOTHING`. Un duel démarré avant la mise en place des
 *   points n'en rapporte aucun.
 *
 * L'implémentation en mémoire sérialise ses écritures (file de promesses), lit les sorties du
 * dépôt mémoire des activités, les blocages du dépôt mémoire de modération, et partage ses
 * données avec le dépôt des équipes en mémoire.
 */
export interface IDuelRepository {
  /**
   * Duel `duelId` si `viewerId` y a accès, sinon `null`. Ne règle rien : le service appelle
   * `settle(at, [duelId])` puis relit quand `isDuelDue` est vrai.
   */
  findForViewer(query: {
    duelId: string;
    viewerId: string;
    hiddenIds: readonly string[];
  }): Promise<DuelDetailReading | null>;

  /**
   * Duels de l'équipe actuelle du lecteur et duels dont il est participant (même après avoir
   * quitté l'équipe). D'abord les duels ouverts enregistrés (`proposed`, `preparing`,
   * `active`), `openLimit` au plus, puis les terminés (`closed`, `declined`, `cancelled`),
   * `finishedLimit` au plus ; dans chaque groupe `created_at DESC, id DESC`. Le service dérive
   * les statuts et range un duel échu non encore réglé parmi les terminés.
   */
  listForViewer(query: {
    viewerId: string;
    openLimit: number;
    finishedLimit: number;
  }): Promise<DuelReading[]>;

  /**
   * Proposition par le capitaine. Sous les verrous des deux équipes, dans cet ordre :
   * `'no-team'`, `'not-captain'`, `'opponent-not-found'` (équipe inconnue, fermée, la sienne,
   * ou blocage entre les deux équipes), `'not-enough-members'` (moins de `participantCount`
   * membres visibles du capitaine), puis annulation des duels ouverts de l'une ou l'autre
   * équipe dont `pending_until <= at` (`finished_at = pending_until`), puis `'team-duel-open'`
   * si l'équipe du capitaine est encore engagée et `'opponent-duel-open'` si l'équipe défiée
   * l'est (une proposition reçue n'engage pas).
   * Crée le duel `proposed` (`created_at = at`, `pending_until`).
   */
  propose(proposal: DuelProposal): Promise<ProposedDuel | DuelProposalRefusal>;

  /**
   * Réponse du capitaine défié, dans cet ordre : `'not-found'` (pas d'accès), `'not-captain'`
   * (pas le capitaine actuel de l'équipe défiée), `'not-proposed'` (plus en attente de
   * réponse). Acceptation : `'opponent-not-found'` (blocage entre les deux équipes, revérifié),
   * `'not-enough-members'` (moins de `participantCount` membres visibles du capitaine défié),
   * `'team-duel-open'` (l'équipe défiée a déjà un duel `preparing` non expiré ou `active`),
   * sinon `preparing` avec `answered_at = at` et le nouveau `pending_until`, et les autres
   * propositions `proposed` ENVOYÉES par l'une des deux équipes passent `cancelled`
   * (`finished_at = LEAST(pending_until, at)`) ; les demandes reçues restent `proposed`. Refus : `declined`,
   * `answered_at = finished_at = at`.
   */
  answer(answer: DuelAnswer): Promise<'accepted' | 'declined' | DuelAnswerRefusal>;

  /**
   * Remplace la sélection du côté du capitaine, dans cet ordre : `'not-found'`,
   * `'not-captain'` (pas capitaine actuel d'une des deux équipes), `'not-preparing'`,
   * `'too-many'` (plus de `participantCount` joueurs), `'player-not-found'` (un joueur n'est
   * pas un membre visible du capitaine). Les joueurs retirés perdent leur ligne, donc leur
   * confirmation ; les joueurs gardés conservent la leur ; les nouveaux arrivent sans
   * confirmation (`selected_at = at`). Ne démarre jamais le duel.
   */
  replaceSelection(
    selection: DuelSelection,
  ): Promise<DuelSelectionChange | DuelSelectionRefusal>;

  /**
   * Confirmation personnelle (`playerId` est toujours le joueur authentifié), dans cet ordre :
   * `'not-found'`, `'not-preparing'`, `'not-selected'` (pas de ligne de sélection, ou plus
   * membre de l'équipe de ce côté). Pose `confirmed_at = at` s'il est vide (une confirmation
   * répétée ne change rien). Si chaque côté compte alors exactement `participant_count`
   * confirmations, le duel démarre dans la même transaction (`active`, bornes de `schedule`) :
   * `'started'`. Deux dernières confirmations simultanées attendent le verrou du duel : un seul
   * départ.
   */
  confirm(confirmation: DuelConfirmation): Promise<'confirmed' | 'started' | DuelConfirmationRefusal>;

  /**
   * Retire la confirmation du joueur avant le départ, mêmes refus que `confirm`. Sans effet si
   * elle était déjà absente.
   */
  withdrawConfirmation(request: DuelPlayerRequest): Promise<'withdrawn' | DuelConfirmationRefusal>;

  /**
   * Annulation par le capitaine actuel d'une des deux équipes, avant le départ, dans cet
   * ordre : `'not-found'`, `'not-captain'`, `'not-cancellable'` (ni `proposed` ni `preparing`
   * à `at`). Pose `cancelled`, `finished_at = at`.
   */
  cancel(request: DuelCaptainRequest): Promise<'cancelled' | DuelCancelRefusal>;

  /**
   * Règle les duels échus, de façon idempotente, sans verrouiller d'équipe ni de joueur :
   * 1. annule les `proposed` ou `preparing` dont `pending_until <= at`
   *    (`finished_at = pending_until`) ;
   * 2. clôt les `active` dont `sync_ends_at <= duelClosingCutoff(at)` : contributions figées
   *    avec la constante d'éligibilité, puis totaux, issue (miroir de `duelOutcome` :
   *    égalité au mètre près), `closed` et `finished_at = at`, points d'équipe des deux côtés
   *    si le duel est `awards_points` (`duelPoints`), puis une notification
   *    `duel_closed` par participant (`dedupe_key` = id du duel, `payload` `{ duelId }`,
   *    `ON CONFLICT DO NOTHING`), le tout dans la même transaction. Instructions séparées,
   *    pas de CTE modifiantes enchaînées (elles partagent un instantané).
   * Sans `duelIds` (démarrage de l'API, minuterie de `DUEL_SETTLE_INTERVAL_MS`) : au plus
   * `DUEL_SETTLE_BATCH_SIZE` duels de chaque sorte, choisis par les index partiels
   * `FOR UPDATE SKIP LOCKED` ; le service relance tant qu'un lot est plein. Avec `duelIds`
   * (lecture d'un duel échu) : `FOR UPDATE` sans `SKIP LOCKED`, pour attendre une clôture en
   * cours et la trouver faite. Un crash avant le COMMIT annule tout : le passage suivant
   * reprend.
   */
  settle(at: Date, duelIds?: readonly string[]): Promise<DuelSettlement>;
}
