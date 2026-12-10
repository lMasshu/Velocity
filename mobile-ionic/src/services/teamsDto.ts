import type { SportType } from "./activityStats";
import type { AccountVisibility, PublicPlayerDto } from "./apiClient";
import { isPracticedSport, type PracticedSport } from "./practicedSports";
import { isSportType } from "./workoutSport";

/*
 * Équipes et duels (#150) : objets renvoyés par l'API d'après le contrat de
 * docs/api-reference.md (« Équipes et duels »), leurs validateurs et les bornes de saisie.
 *
 * Le mobile n'a pas Zod : chaque validateur reçoit une valeur JSON brute et renvoie l'objet
 * typé, recopié champ par champ (un champ inconnu n'est jamais transmis), ou `null` s'il est
 * illisible. Dans une liste, une entrée illisible est écartée sans faire échouer les autres.
 */

/** Onglet Équipes de la page Amis : les notifications et le profil d'un coéquipier y mènent. */
export const TEAMS_TAB_PATH = "/amis?onglet=equipes";
export const TEAM_DUELS_PATH = `${TEAMS_TAB_PATH}&section=duels`;

export type TeamSection = "classement" | "duels" | "membres";

export function teamSectionFromSearch(search: string): TeamSection {
  const section = new URLSearchParams(search).get("section");
  return section === "duels" || section === "membres" ? section : "classement";
}

/** Nom d'équipe : 3 à 40 caractères une fois retirés les espaces de début et de fin. */
export const TEAM_NAME_MIN_LENGTH = 3;
export const TEAM_NAME_MAX_LENGTH = 40;

/** Membres au plus dans une équipe (un compte sanctionné ne prend pas de place). */
export const TEAM_MAX_MEMBERS = 20;

/** Recherche d'une équipe adverse : 2 à 40 caractères une fois retirés les espaces. */
export const TEAM_SEARCH_MIN_LENGTH = 2;
export const TEAM_SEARCH_MAX_LENGTH = 40;

/** Participants confirmés exigés de chaque côté d'un duel. */
export const DUEL_MIN_PARTICIPANTS = 1;
export const DUEL_MAX_PARTICIPANTS = 20;

export const TEAM_ROLES = ["captain", "member"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

/**
 * Statut présenté d'un duel, dérivé par l'API à l'instant de la réponse : `syncing`
 * (« Synchronisation en cours ») va de la fin de la compétition à la clôture.
 */
export const DUEL_STATUSES = [
  "proposed",
  "preparing",
  "active",
  "syncing",
  "closed",
  "declined",
  "cancelled",
] as const;
export type DuelStatus = (typeof DUEL_STATUSES)[number];

/** Duels ouverts, listés par l'API avant les terminés (`closed`, `declined`, `cancelled`). */
const OPEN_DUEL_STATUSES: readonly DuelStatus[] = [
  "proposed",
  "preparing",
  "active",
  "syncing",
];

export function isOpenDuelStatus(status: DuelStatus): boolean {
  return OPEN_DUEL_STATUSES.includes(status);
}

/** `challenger` : l'équipe qui a proposé le duel ; `challenged` : l'équipe défiée. */
export const DUEL_SIDES = ["challenger", "challenged"] as const;
export type DuelSide = (typeof DUEL_SIDES)[number];

/**
 * Joueur d'une équipe, d'une invitation ou d'une sélection : les champs des autres listes de
 * joueurs, tous renseignés. Il s'utilise partout où un `PublicPlayerDto` est attendu.
 */
export interface TeamPlayerDto extends PublicPlayerDto {
  /** Chemin de la photo (à passer à `apiClient.resolveUrl`), `null` sans photo. */
  avatarUrl: string | null;
  /** Sport du profil ; `null` s'il n'est pas renseigné ou inconnu de cette version. */
  practicedSport: PracticedSport | null;
  accountVisibility: AccountVisibility;
}

export interface TeamSportScheduleDto {
  /** Sport de la semaine en cours. */
  current: SportType;
  /** Changement programmé par le capitaine ; `startsAt` : lundi suivant, 00:00 UTC. */
  next: { sport: SportType; startsAt: string } | null;
}

export interface TeamMemberDto {
  player: TeamPlayerDto;
  role: TeamRole;
  joinedAt: string;
  isMe: boolean;
}

/**
 * Points d'équipe (#199) : total cumulé, rang au classement général (ex æquo au même rang,
 * `null` pour une équipe fermée) et duel ouvert, qui empêche d'en proposer un autre.
 */
export interface TeamStandingDto {
  points: number;
  rank: number | null;
  hasOpenDuel: boolean;
}

/** Mon équipe : `GET /api/teams/me`, création, acceptation d'une invitation. */
export interface MyTeamDto extends TeamStandingDto {
  id: string;
  name: string;
  /** Photo de l'équipe, à charger avec `apiClient.fetchTeamAvatar`, ou `null`. */
  avatarUrl: string | null;
  createdAt: string;
  myRole: TeamRole;
  /** Prochaine modification de nom permise, null si disponible maintenant. */
  nameEditableAt: string | null;
  /** Prochaine modification de photo permise, null si disponible maintenant. */
  avatarEditableAt: string | null;
  /** Plafond de membres de l'équipe. */
  maxMembers: number;
  sport: TeamSportScheduleDto;
  /**
   * Moi et les membres que je peux voir, capitaine en tête, puis par pseudo. Un capitaine
   * bloqué ou sanctionné n'y figure pas : la liste peut n'avoir aucun capitaine.
   */
  members: TeamMemberDto[];
}

/** Autre équipe : adversaire trouvé par la recherche, équipe qui m'invite. */
export interface TeamSummaryDto {
  id: string;
  name: string;
  /** Photo de l'équipe, à charger avec `apiClient.fetchTeamAvatar`, ou `null`. */
  avatarUrl: string | null;
  /** Membres non sanctionnés, ceux que compte le plafond. */
  memberCount: number;
  /** Sport de la semaine en cours. */
  sport: SportType;
}

/** Profil d'équipe consulté sans dévoiler d'identité ou de données individuelles. */
export interface TeamProfileDto extends TeamStandingDto {
  id: string;
  name: string;
  avatarUrl: string | null;
  createdAt: string;
  memberCount: number;
  sport: SportType;
}

/** Ligne du classement général des équipes (#199). */
export interface TeamRankingEntryDto {
  /** Rang de compétition : même rang à points égaux (1, 1, 3). */
  rank: number;
  team: TeamSummaryDto;
  points: number;
  wins: number;
  draws: number;
  losses: number;
}

/** Classement général des équipes : `GET /api/teams/leaderboard` (#199). */
export interface TeamRankingDto {
  teams: TeamRankingEntryDto[];
  /** Mon équipe, même hors des lignes renvoyées ; `null` sans équipe. */
  me: { rank: number; points: number } | null;
}

export interface TeamLeaderboardEntryDto {
  /** Rang de compétition : même rang à distance égale (1, 1, 3). */
  rank: number;
  isMe: boolean;
  player: TeamPlayerDto;
  role: TeamRole;
  distanceMeters: number;
  activityCount: number;
}

/** Membre au compte privé dont je ne suis pas ami réciproque : ni rang, ni distance. */
export interface TeamLeaderboardUnrankedDto {
  player: TeamPlayerDto;
  role: TeamRole;
}

export interface TeamLeaderboardDto {
  /** Semaine UTC : du lundi 00:00 inclus au lundi suivant 00:00 exclu. */
  week: { start: string; end: string };
  /** Sport de la semaine : seules ses sorties comptent. */
  sport: SportType;
  entries: TeamLeaderboardEntryDto[];
  /** Membres affichés avec « Distance privée ». */
  unranked: TeamLeaderboardUnrankedDto[];
}

/** Invitation en attente envoyée par mon équipe. */
export interface SentTeamInvitationDto {
  id: string;
  createdAt: string;
  /** Joueur invité. */
  player: TeamPlayerDto;
}

/** Invitation en attente que j'ai reçue. */
export interface ReceivedTeamInvitationDto {
  id: string;
  createdAt: string;
  team: TeamSummaryDto;
  /** Capitaine au moment de l'envoi. */
  inviter: TeamPlayerDto;
}

/** Corps de `POST /api/teams`. */
export interface NewTeamDto {
  name: string;
  sport: SportType;
}

/** Corps de `POST /api/duels`. */
export interface DuelProposalDto {
  opponentTeamId: string;
  sport: SportType;
  participantCount: number;
}

/** Mon côté du duel : celui de ma participation, sinon celui de mon équipe actuelle. */
export interface DuelMyTeamDto {
  id: string;
  name: string;
  side: DuelSide;
  /** Sélectionnés et confirmés de ce côté, y compris ceux que `lineup` n'affiche pas. */
  selectedCount: number;
  confirmedCount: number;
  /** Total de ce côté à partir du départ ; `null` avant. */
  distanceMeters: number | null;
}

/** Équipe adverse : jamais sa liste ni ses contributions individuelles. */
export interface DuelOpponentDto {
  id: string;
  name: string;
  /** Photo publique de l'équipe adverse ; absente face à une API antérieure. */
  avatarUrl?: string | null;
  confirmedCount: number;
  distanceMeters: number | null;
}

export interface DuelMeDto {
  /** Rôle actuel dans l'équipe de mon côté ; `null` si je l'ai quittée. */
  role: TeamRole | null;
  selected: boolean;
  confirmed: boolean;
  /** Ma contribution, participant confirmé d'un duel commencé ; sinon `null`. */
  contributionMeters: number | null;
}

/** Points d'équipe gagnés par un duel clos (#199), de mon point de vue. */
export interface DuelPointsDto {
  myTeam: number;
  opponent: number;
}

/**
 * Résultat identique pour les deux équipes : un gagnant, ou l'égalité au mètre près. `points`
 * vaut `null` pour un duel démarré avant les points d'équipe, ou face à une API antérieure.
 */
export type DuelResultDto =
  | { winnerTeamId: string; draw: false; points: DuelPointsDto | null }
  | { winnerTeamId: null; draw: true; points: DuelPointsDto | null };

/**
 * Échéances et résultat selon le statut. Chaque statut garantit les dates qu'il affiche ;
 * celles qui n'ont pas de sens pour lui valent toujours `null`.
 */
export type DuelTimelineDto =
  | {
      /** En attente de la réponse, puis des sélections et confirmations. */
      status: "proposed" | "preparing";
      /** Échéance de la réponse (`proposed`) ou du départ (`preparing`). */
      pendingUntil: string;
      startsAt: null;
      competitionEndsAt: null;
      syncEndsAt: null;
      finishedAt: null;
      result: null;
    }
  | {
      /** Compétition en cours, puis « Synchronisation en cours ». */
      status: "active" | "syncing";
      pendingUntil: null;
      startsAt: string;
      /** Fin de la compétition (exclue) : une sortie compte si elle commence avant. */
      competitionEndsAt: string;
      /** Fin de la synchronisation : une sortie compte si l'API l'a reçue avant. */
      syncEndsAt: string;
      finishedAt: null;
      result: null;
    }
  | {
      status: "closed";
      pendingUntil: null;
      startsAt: string;
      competitionEndsAt: string;
      syncEndsAt: string;
      /** Heure de la clôture. */
      finishedAt: string;
      result: DuelResultDto;
    }
  | {
      /** Refusé, ou annulé (par un capitaine, fermeture d'une équipe, hors délai). */
      status: "declined" | "cancelled";
      pendingUntil: null;
      startsAt: null;
      competitionEndsAt: null;
      syncEndsAt: null;
      finishedAt: string;
      result: null;
    };

export interface DuelCommonDto {
  id: string;
  sport: SportType;
  /** Participants confirmés exigés de chaque côté. */
  participantCount: number;
  createdAt: string;
  /** Acceptation ou refus du capitaine défié. */
  answeredAt: string | null;
  myTeam: DuelMyTeamDto;
  opponent: DuelOpponentDto;
  me: DuelMeDto;
}

/** Duel tel que le liste `GET /api/duels` (sans la sélection). */
export type DuelDto = DuelCommonDto & DuelTimelineDto;

export interface DuelLineupEntryDto {
  player: TeamPlayerDto;
  confirmed: boolean;
}

/**
 * Participant adverse : un compte public avec son profil (`alias` à `null`), un compte privé
 * sous un alias propre au duel (« user-… », `player` à `null`). Jamais sa distance.
 */
export interface DuelOpponentEntryDto {
  player: TeamPlayerDto | null;
  alias: string | null;
  confirmed: boolean;
}

/** Détail d'un duel et réponse de chaque écriture : la sélection de mon côté en plus. */
export type DuelDetailDto = DuelDto & {
  /** Ma sélection, joueurs masqués écartés ; `null` si je ne suis plus membre de mon côté. */
  lineup: DuelLineupEntryDto[] | null;
  /** Sélection adverse ; absente d'une API plus ancienne ou illisible, `null` comme `lineup`. */
  opponentLineup?: DuelOpponentEntryDto[] | null;
};

/* ------------------------------------------------------------------------------------------ */
/* Saisies : mêmes règles que l'API, pour prévenir un refus avant l'envoi.                    */
/* ------------------------------------------------------------------------------------------ */

/** Caractère de contrôle (catégorie Unicode Cc) : U+0000 à U+001F et U+007F à U+009F. */
function isControlCharacter(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

/**
 * Nom d'équipe déjà débarrassé de ses espaces de début et de fin : 3 à 40 caractères comptés
 * en points de code (une émoticône compte pour un), sans caractère de contrôle.
 */
export function isValidTeamName(name: string): boolean {
  if (name !== name.trim()) return false;

  const characters = [...name];
  return (
    characters.length >= TEAM_NAME_MIN_LENGTH &&
    characters.length <= TEAM_NAME_MAX_LENGTH &&
    !characters.some(isControlCharacter)
  );
}

/** Nom saisi sans ses espaces de début et de fin, ou `null` s'il reste invalide. */
export function normalizeTeamName(raw: string): string | null {
  const name = raw.trim();
  return isValidTeamName(name) ? name : null;
}

/** Recherche sans ses espaces de début et de fin, ou `null` hors de 2 à 40 caractères. */
export function normalizeTeamSearch(raw: string): string | null {
  const search = raw.trim();
  return search.length >= TEAM_SEARCH_MIN_LENGTH &&
    search.length <= TEAM_SEARCH_MAX_LENGTH
    ? search
    : null;
}

/* ------------------------------------------------------------------------------------------ */
/* Validateurs des réponses de l'API.                                                         */
/* ------------------------------------------------------------------------------------------ */

/** Objet JSON (jamais un tableau) : chaque champ lu est `unknown` jusqu'à sa vérification. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Tableau à valider élément par élément (sans le `any[]` d'`Array.isArray`). */
function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

/** Texte non vide : identifiant, nom, pseudo. */
function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isNullableText(value: unknown): value is string | null {
  return value === null || isText(value);
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isNullableDate(value: unknown): value is string | null {
  return value === null || isDate(value);
}

/** Entier positif ou nul : compteur, niveau, points de progression. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveCount(value: unknown): value is number {
  return isCount(value) && value >= 1;
}

/** Distance en mètres, positive ou nulle. */
function isMeters(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isNullableMeters(value: unknown): value is number | null {
  return value === null || isMeters(value);
}

function isTeamRole(value: unknown): value is TeamRole {
  return TEAM_ROLES.some((role) => role === value);
}

function isDuelSide(value: unknown): value is DuelSide {
  return DUEL_SIDES.some((side) => side === value);
}

function isAccountVisibility(value: unknown): value is AccountVisibility {
  return value === "public" || value === "private";
}

/** Même identifiant, casse ignorée : l'API renvoie les UUID en minuscules. */
function isSameId(first: string, second: string): boolean {
  return first.toLowerCase() === second.toLowerCase();
}

/** Entrées lisibles d'une liste, ou `null` si la valeur n'est pas une liste. */
export function toValidList<T>(
  value: unknown,
  toItem: (item: unknown) => T | null,
): T[] | null {
  if (!isUnknownArray(value)) return null;

  return value.flatMap((item) => {
    const valid = toItem(item);
    return valid === null ? [] : [valid];
  });
}

/**
 * Joueur recopié champ par champ. Une photo absente vaut `null` ; un sport du profil inconnu
 * (API plus récente) s'affiche comme non renseigné, sans écarter le joueur. Un cadre d'avatar
 * qui n'est pas une chaîne est ignoré : purement décoratif, il n'écarte pas le joueur.
 */
export function toTeamPlayer(value: unknown): TeamPlayerDto | null {
  if (!isRecord(value)) return null;

  const {
    id,
    username,
    level,
    experience,
    createdAt,
    avatarUrl,
    practicedSport,
    accountVisibility,
    equippedFrame,
  } = value;
  if (
    !isText(id) ||
    !isText(username) ||
    !isCount(level) ||
    !isCount(experience) ||
    !isDate(createdAt) ||
    !(
      avatarUrl === undefined ||
      avatarUrl === null ||
      typeof avatarUrl === "string"
    ) ||
    !isAccountVisibility(accountVisibility)
  ) {
    return null;
  }

  return {
    id,
    username,
    level,
    experience,
    createdAt,
    avatarUrl: typeof avatarUrl === "string" ? avatarUrl : null,
    practicedSport: isPracticedSport(practicedSport) ? practicedSport : null,
    accountVisibility,
    ...(typeof equippedFrame === "string" ? { equippedFrame } : {}),
  };
}

export function toTeamSportSchedule(
  value: unknown,
): TeamSportScheduleDto | null {
  if (!isRecord(value)) return null;

  const { current, next } = value;
  if (!isSportType(current)) return null;
  if (next === null) return { current, next: null };
  if (!isRecord(next)) return null;

  const { sport, startsAt } = next;
  return isSportType(sport) && isDate(startsAt)
    ? { current, next: { sport, startsAt } }
    : null;
}

function toTeamMember(value: unknown): TeamMemberDto | null {
  if (!isRecord(value)) return null;

  const player = toTeamPlayer(value.player);
  const { role, joinedAt, isMe } = value;
  return player &&
    isTeamRole(role) &&
    isDate(joinedAt) &&
    typeof isMe === "boolean"
    ? { player, role, joinedAt, isMe }
    : null;
}

/** Points d'équipe portés par l'équipe elle-même ; `null` s'ils manquent ou sont illisibles. */
function toTeamStanding(
  value: Record<string, unknown>,
): TeamStandingDto | null {
  const { points, rank, hasOpenDuel } = value;
  return isCount(points) &&
    (rank === null || isPositiveCount(rank)) &&
    typeof hasOpenDuel === "boolean"
    ? { points, rank, hasOpenDuel }
    : null;
}

export function toMyTeam(value: unknown): MyTeamDto | null {
  if (!isRecord(value)) return null;

  const {
    id,
    name,
    avatarUrl,
    createdAt,
    myRole,
    nameEditableAt,
    avatarEditableAt,
    maxMembers,
  } = value;
  const sport = toTeamSportSchedule(value.sport);
  const members = toValidList(value.members, toTeamMember);
  const standing = toTeamStanding(value);
  if (
    !isText(id) ||
    !isText(name) ||
    !isNullableText(avatarUrl) ||
    !isDate(createdAt) ||
    !isTeamRole(myRole) ||
    !isNullableDate(nameEditableAt) ||
    !isNullableDate(avatarEditableAt) ||
    !isPositiveCount(maxMembers) ||
    !sport ||
    !members ||
    !standing
  ) {
    return null;
  }

  return {
    id,
    name,
    avatarUrl,
    createdAt,
    myRole,
    nameEditableAt,
    avatarEditableAt,
    maxMembers,
    sport,
    members,
    ...standing,
  };
}

export function toTeamSummary(value: unknown): TeamSummaryDto | null {
  if (!isRecord(value)) return null;

  const { id, name, avatarUrl, memberCount, sport } = value;
  return isText(id) &&
    isText(name) &&
    isNullableText(avatarUrl) &&
    isCount(memberCount) &&
    isSportType(sport)
    ? { id, name, avatarUrl, memberCount, sport }
    : null;
}

export function toTeamProfile(value: unknown): TeamProfileDto | null {
  if (!isRecord(value)) return null;

  const { id, name, avatarUrl, createdAt, memberCount, sport } = value;
  const standing = toTeamStanding(value);
  return isText(id) &&
    isText(name) &&
    isNullableText(avatarUrl) &&
    isDate(createdAt) &&
    isCount(memberCount) &&
    isSportType(sport) &&
    standing
    ? { id, name, avatarUrl, createdAt, memberCount, sport, ...standing }
    : null;
}

function toTeamRankingEntry(value: unknown): TeamRankingEntryDto | null {
  if (!isRecord(value)) return null;

  const team = toTeamSummary(value.team);
  const { rank, points, wins, draws, losses } = value;
  return team &&
    isPositiveCount(rank) &&
    isCount(points) &&
    isCount(wins) &&
    isCount(draws) &&
    isCount(losses)
    ? { rank, team, points, wins, draws, losses }
    : null;
}

export function toTeamRanking(value: unknown): TeamRankingDto | null {
  if (!isRecord(value)) return null;

  const teams = toValidList(value.teams, toTeamRankingEntry);
  if (!teams) return null;
  if (value.me === null) return { teams, me: null };
  if (!isRecord(value.me)) return null;

  const { rank, points } = value.me;
  return isPositiveCount(rank) && isCount(points)
    ? { teams, me: { rank, points } }
    : null;
}

/** Semaine lisible, début avant la fin. */
function toTeamWeek(value: unknown): TeamLeaderboardDto["week"] | null {
  if (!isRecord(value)) return null;

  const { start, end } = value;
  return isDate(start) && isDate(end) && Date.parse(start) < Date.parse(end)
    ? { start, end }
    : null;
}

function toLeaderboardEntry(value: unknown): TeamLeaderboardEntryDto | null {
  if (!isRecord(value)) return null;

  const player = toTeamPlayer(value.player);
  const { rank, isMe, role, distanceMeters, activityCount } = value;
  return player &&
    isPositiveCount(rank) &&
    typeof isMe === "boolean" &&
    isTeamRole(role) &&
    isMeters(distanceMeters) &&
    isCount(activityCount)
    ? { rank, isMe, player, role, distanceMeters, activityCount }
    : null;
}

function toUnrankedMember(value: unknown): TeamLeaderboardUnrankedDto | null {
  if (!isRecord(value)) return null;

  const player = toTeamPlayer(value.player);
  const { role } = value;
  return player && isTeamRole(role) ? { player, role } : null;
}

export function toTeamLeaderboard(value: unknown): TeamLeaderboardDto | null {
  if (!isRecord(value)) return null;

  const week = toTeamWeek(value.week);
  const { sport } = value;
  const entries = toValidList(value.entries, toLeaderboardEntry);
  const unranked = toValidList(value.unranked, toUnrankedMember);
  return week && isSportType(sport) && entries && unranked
    ? { week, sport, entries, unranked }
    : null;
}

export function toSentTeamInvitation(
  value: unknown,
): SentTeamInvitationDto | null {
  if (!isRecord(value)) return null;

  const { id, createdAt } = value;
  const player = toTeamPlayer(value.player);
  return isText(id) && isDate(createdAt) && player
    ? { id, createdAt, player }
    : null;
}

export function toReceivedTeamInvitation(
  value: unknown,
): ReceivedTeamInvitationDto | null {
  if (!isRecord(value)) return null;

  const { id, createdAt } = value;
  const team = toTeamSummary(value.team);
  const inviter = toTeamPlayer(value.inviter);
  return isText(id) && isDate(createdAt) && team && inviter
    ? { id, createdAt, team, inviter }
    : null;
}

function toDuelMyTeam(value: unknown): DuelMyTeamDto | null {
  if (!isRecord(value)) return null;

  const { id, name, side, selectedCount, confirmedCount, distanceMeters } =
    value;
  return isText(id) &&
    isText(name) &&
    isDuelSide(side) &&
    isCount(selectedCount) &&
    isCount(confirmedCount) &&
    isNullableMeters(distanceMeters)
    ? { id, name, side, selectedCount, confirmedCount, distanceMeters }
    : null;
}

function toDuelOpponent(value: unknown): DuelOpponentDto | null {
  if (!isRecord(value)) return null;

  const { id, name, confirmedCount, distanceMeters } = value;
  return isText(id) &&
    isText(name) &&
    isCount(confirmedCount) &&
    isNullableMeters(distanceMeters)
    ? { id, name, confirmedCount, distanceMeters }
    : null;
}

function toDuelMe(value: unknown): DuelMeDto | null {
  if (!isRecord(value)) return null;

  const { role, selected, confirmed, contributionMeters } = value;
  return (role === null || isTeamRole(role)) &&
    typeof selected === "boolean" &&
    typeof confirmed === "boolean" &&
    isNullableMeters(contributionMeters)
    ? { role, selected, confirmed, contributionMeters }
    : null;
}

/**
 * Résultat d'un duel clos : une égalité n'a pas de gagnant, et le gagnant est l'une des deux
 * équipes du duel, dont l'identifiant est repris tel quel (`myTeam.id` ou `opponent.id`) :
 * l'écran peut le comparer sans tenir compte de la casse, et les deux côtés affichent le
 * même résultat.
 */
function toDuelResult(
  value: unknown,
  teamIds: readonly string[],
): DuelResultDto | null {
  if (!isRecord(value)) return null;

  const { winnerTeamId, draw } = value;
  const points = toDuelPoints(value.points);
  if (draw === true) {
    return winnerTeamId === null
      ? { winnerTeamId: null, draw: true, points }
      : null;
  }
  if (draw !== false || !isText(winnerTeamId)) return null;

  const winner = teamIds.find((teamId) => isSameId(teamId, winnerTeamId));
  return winner === undefined
    ? null
    : { winnerTeamId: winner, draw: false, points };
}

/** Points d'un duel clos ; absents ou illisibles, le résultat reste affiché sans eux. */
function toDuelPoints(value: unknown): DuelPointsDto | null {
  if (!isRecord(value)) return null;

  const { myTeam, opponent } = value;
  return isCount(myTeam) && isCount(opponent) ? { myTeam, opponent } : null;
}

/** Dates et résultat exigés par le statut ; les autres sont ramenés à `null`. */
function toDuelTimeline(
  value: Record<string, unknown>,
  teamIds: readonly string[],
): DuelTimelineDto | null {
  const {
    status,
    pendingUntil,
    startsAt,
    competitionEndsAt,
    syncEndsAt,
    finishedAt,
  } = value;

  switch (status) {
    case "proposed":
    case "preparing":
      return isDate(pendingUntil)
        ? {
            status,
            pendingUntil,
            startsAt: null,
            competitionEndsAt: null,
            syncEndsAt: null,
            finishedAt: null,
            result: null,
          }
        : null;
    case "active":
    case "syncing":
      return isDate(startsAt) && isDate(competitionEndsAt) && isDate(syncEndsAt)
        ? {
            status,
            pendingUntil: null,
            startsAt,
            competitionEndsAt,
            syncEndsAt,
            finishedAt: null,
            result: null,
          }
        : null;
    case "closed": {
      const result = toDuelResult(value.result, teamIds);
      return isDate(startsAt) &&
        isDate(competitionEndsAt) &&
        isDate(syncEndsAt) &&
        isDate(finishedAt) &&
        result
        ? {
            status,
            pendingUntil: null,
            startsAt,
            competitionEndsAt,
            syncEndsAt,
            finishedAt,
            result,
          }
        : null;
    }
    case "declined":
    case "cancelled":
      return isDate(finishedAt)
        ? {
            status,
            pendingUntil: null,
            startsAt: null,
            competitionEndsAt: null,
            syncEndsAt: null,
            finishedAt,
            result: null,
          }
        : null;
    default:
      // Statut inconnu (API plus récente) : le duel est écarté.
      return null;
  }
}

/** Duel de la liste ; un éventuel `lineup` n'est pas recopié. */
export function toDuel(value: unknown): DuelDto | null {
  if (!isRecord(value)) return null;

  const { id, sport, participantCount, createdAt, answeredAt } = value;
  const myTeam = toDuelMyTeam(value.myTeam);
  const opponent = toDuelOpponent(value.opponent);
  const me = toDuelMe(value.me);
  if (
    !isText(id) ||
    !isSportType(sport) ||
    !isPositiveCount(participantCount) ||
    !isDate(createdAt) ||
    !isNullableDate(answeredAt) ||
    !myTeam ||
    !opponent ||
    !me ||
    isSameId(myTeam.id, opponent.id)
  ) {
    return null;
  }

  const timeline = toDuelTimeline(value, [myTeam.id, opponent.id]);
  if (!timeline) return null;

  return {
    id,
    sport,
    participantCount,
    createdAt,
    answeredAt,
    myTeam,
    opponent,
    me,
    ...timeline,
  };
}

function toDuelLineupEntry(value: unknown): DuelLineupEntryDto | null {
  if (!isRecord(value)) return null;

  const player = toTeamPlayer(value.player);
  const { confirmed } = value;
  return player && typeof confirmed === "boolean"
    ? { player, confirmed }
    : null;
}

function toDuelOpponentEntry(value: unknown): DuelOpponentEntryDto | null {
  if (!isRecord(value) || typeof value.confirmed !== "boolean") return null;

  const { confirmed } = value;
  if (value.player === null) {
    return typeof value.alias === "string" && value.alias.trim() !== ""
      ? { player: null, alias: value.alias, confirmed }
      : null;
  }
  const player = toTeamPlayer(value.player);
  return player ? { player, alias: null, confirmed } : null;
}

/**
 * Duel détaillé : `lineup` est obligatoire, liste (entrées illisibles écartées) ou `null`.
 * `opponentLineup` est facultatif : illisible, il est seulement omis.
 */
export function toDuelDetail(value: unknown): DuelDetailDto | null {
  const duel = toDuel(value);
  if (!duel || !isRecord(value)) return null;

  const { lineup, opponentLineup } = value;
  const opponents =
    opponentLineup === null
      ? { opponentLineup: null }
      : (() => {
          const list = toValidList(opponentLineup, toDuelOpponentEntry);
          return list ? { opponentLineup: list } : {};
        })();
  if (lineup === null) return { ...duel, lineup: null, ...opponents };

  const entries = toValidList(lineup, toDuelLineupEntry);
  return entries ? { ...duel, lineup: entries, ...opponents } : null;
}
