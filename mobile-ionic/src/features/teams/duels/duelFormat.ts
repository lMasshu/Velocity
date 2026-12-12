import { formatDistanceKm } from "../../../services/friendActivityFormat";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import type { DuelDto, DuelStatus } from "../../../services/teamsDto";
import { formatTeamMoment, teamSportNoun } from "../teamFormat";

/*
 * Textes des duels (#150) : statuts, échéances, temps restant et distances. Les dates de
 * l'API sont en UTC ; elles s'affichent dans le fuseau de l'appareil. Tous les textes sont
 * relatifs au lecteur (« ton équipe »), mais le résultat d'un duel clos est le même pour les
 * deux équipes : l'équipe gagnante, ou l'égalité.
 */

/** Espace insécable : un nombre et son unité ne se séparent pas en fin de ligne. */
const NBSP = "\u00a0";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Durées fixées par l'API (docs/api-reference.md, « Duels »), annoncées avant la confirmation. */
export const DUEL_COMPETITION_DAYS = 7;
export const DUEL_SYNC_HOURS = 24;
export const DUEL_COMPETITION_MS = DUEL_COMPETITION_DAYS * DAY_MS;
export const DUEL_SYNC_MS = DUEL_SYNC_HOURS * HOUR_MS;
/** Délai de réponse du capitaine défié, puis délai de sélection et de confirmation. */
export const DUEL_PROPOSAL_HOURS = 48;
export const DUEL_PREPARATION_HOURS = 72;
/** L'API clôt un duel une minute au moins après la fin de la synchronisation. */
const DUEL_CLOSING_DELAY_MS = MINUTE_MS;

/** « 7 jours » et « 24 h », dans les textes qui annoncent la durée d'un duel. */
export const DUEL_COMPETITION_DURATION = formatCount(
  DUEL_COMPETITION_DAYS,
  "jour",
  "jours",
);
export const DUEL_SYNC_DURATION = `${formatMetricNumber(DUEL_SYNC_HOURS)}${NBSP}h`;
export const DUEL_PROPOSAL_DURATION = `${formatMetricNumber(DUEL_PROPOSAL_HOURS)}${NBSP}h`;
export const DUEL_PREPARATION_DURATION = `${formatMetricNumber(DUEL_PREPARATION_HOURS)}${NBSP}h`;

const STATUS_LABELS: Record<DuelStatus, string> = {
  proposed: "Proposé",
  preparing: "En préparation",
  active: "En cours",
  syncing: "Synchronisation en cours",
  closed: "Terminé",
  declined: "Refusé",
  cancelled: "Annulé",
};

/** Statut présenté par l'API, tel qu'il s'affiche : « En préparation », « Terminé ». */
export function duelStatusLabel(status: DuelStatus): string {
  return STATUS_LABELS[status];
}

/** Couleur du badge de statut : en attente, en cours, synchronisation, terminé, abandonné. */
export type DuelTone = "waiting" | "live" | "syncing" | "done" | "off";

const STATUS_TONES: Record<DuelStatus, DuelTone> = {
  proposed: "waiting",
  preparing: "waiting",
  active: "live",
  syncing: "syncing",
  closed: "done",
  declined: "off",
  cancelled: "off",
};

export function duelStatusTone(status: DuelStatus): DuelTone {
  return STATUS_TONES[status];
}

/** Nombre avec son nom, au singulier pour 0 et 1 : « 1 jour », « 3 heures ». */
function formatCount(count: number, singular: string, plural: string): string {
  return `${formatMetricNumber(count)}${NBSP}${count > 1 ? plural : singular}`;
}

/** Format du duel : « 2 contre 2 », sans coupure de ligne. */
export function formatDuelFormat(participantCount: number): string {
  const count = formatMetricNumber(participantCount);
  return `${count}${NBSP}contre${NBSP}${count}`;
}

/** « 1 participant confirmé », « 3 participants confirmés ». */
export function formatConfirmedParticipants(count: number): string {
  return formatCount(count, "participant confirmé", "participants confirmés");
}

/** Confirmations d'un côté : « 1/2 confirmé », « 2/2 confirmés ». */
export function formatConfirmations(
  confirmed: number,
  participantCount: number,
): string {
  const label = confirmed > 1 ? "confirmés" : "confirmé";
  return `${formatMetricNumber(confirmed)}/${formatMetricNumber(participantCount)}\u00a0${label}`;
}

/** Joueurs d'une sélection : « 1 joueur sur 2 », « 2 joueurs sur 2 ». */
export function formatSelectionCount(
  selected: number,
  participantCount: number,
): string {
  return `${formatCount(selected, "joueur", "joueurs")} sur ${formatMetricNumber(participantCount)}`;
}

/**
 * Temps restant en notation compacte, de la plus grande unité utile à la minute :
 * « 2j:23h:05m », « 2h:05m », « 12m », « moins d'une minute ». Les unités qui suivent la
 * première sont sur deux chiffres. Les secondes sont ignorées : l'affichage se rafraîchit
 * toutes les 30 s.
 */
export function formatDuelRemaining(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < MINUTE_MS) {
    return "moins d’une minute";
  }

  const totalMinutes = Math.floor(milliseconds / MINUTE_MS);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  const pad = (value: number) => String(value).padStart(2, "0");

  if (days > 0) return `${days}j:${pad(hours)}h:${pad(minutes)}m`;
  if (hours > 0) return `${hours}h:${pad(minutes)}m`;
  return `${minutes}m`;
}

const dayWithYear = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

const timeOfDay = new Intl.DateTimeFormat("fr-FR", {
  hour: "2-digit",
  minute: "2-digit",
});

/**
 * Instant en heure locale, comme le reste de l'onglet Équipes : « lundi 7 décembre à 18:30 ».
 * L'année s'ajoute quand elle diffère de celle de `now` (un duel terminé l'an dernier).
 */
export function formatDuelMoment(at: string | number, now: number): string {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return "date inconnue";
  if (date.getFullYear() === new Date(now).getFullYear()) {
    return formatTeamMoment(date.toISOString());
  }

  return `${dayWithYear.format(date)} à ${timeOfDay.format(date)}`;
}

function formatMeters(meters: number): string {
  return `${formatMetricNumber(Math.round(meters))}${NBSP}m`;
}

/** Total d'une équipe : « 23,8 km » ; « – » tant que l'API ne l'a pas calculé. */
function formatTotal(meters: number | null): string {
  return meters === null ? "–" : formatDistanceKm(meters);
}

/**
 * Totaux des deux équipes. L'issue se joue au mètre près : quand l'arrondi à la centaine de
 * mètres rendrait deux totaux différents identiques, ils s'affichent en mètres, pour ne pas
 * montrer « 12,3 km » des deux côtés avec une équipe gagnante.
 */
export function formatDuelScores(
  mine: number | null,
  theirs: number | null,
): { mine: string; theirs: string } {
  if (
    mine !== null &&
    theirs !== null &&
    Math.round(mine) !== Math.round(theirs) &&
    formatDistanceKm(mine) === formatDistanceKm(theirs)
  ) {
    return { mine: formatMeters(mine), theirs: formatMeters(theirs) };
  }

  return { mine: formatTotal(mine), theirs: formatTotal(theirs) };
}

/** Les deux totaux sont connus : compétition en cours, synchronisation ou duel clos. */
export function hasDuelScores(duel: DuelDto): boolean {
  return (
    duel.status === "active" ||
    duel.status === "syncing" ||
    duel.status === "closed"
  );
}

/** Résultat d'un duel clos, identique pour les deux équipes ; `null` avant la clôture. */
export function duelResultLabel(duel: DuelDto): string | null {
  if (duel.status !== "closed") return null;
  if (duel.result.draw) return "Égalité";

  const winner =
    duel.result.winnerTeamId === duel.myTeam.id
      ? duel.myTeam.name
      : duel.opponent.name;
  return `Équipe gagnante : ${winner}`;
}

/**
 * Prochaine échéance qui change le statut présenté par l'API, en millisecondes : réponse ou
 * départ attendus, fin de la compétition, clôture (une minute après la synchronisation).
 * `null` pour un duel terminé.
 */
export function nextDuelDeadline(duel: DuelDto): number | null {
  switch (duel.status) {
    case "proposed":
    case "preparing":
      return Date.parse(duel.pendingUntil);
    case "active":
      return Date.parse(duel.competitionEndsAt);
    case "syncing":
      return Date.parse(duel.syncEndsAt) + DUEL_CLOSING_DELAY_MS;
    default:
      return null;
  }
}

/** Fins de la compétition et de la synchronisation d'un duel qui commencerait à `startsAt`. */
export function projectedDuelSchedule(startsAt: number): {
  competitionEndsAt: number;
  syncEndsAt: number;
} {
  const competitionEndsAt = startsAt + DUEL_COMPETITION_MS;
  return { competitionEndsAt, syncEndsAt: competitionEndsAt + DUEL_SYNC_MS };
}

/**
 * Ma confirmation est la dernière attendue : l'autre équipe est au complet et il ne manque
 * que moi de mon côté. L'API démarre alors le duel dans la même requête.
 */
export function startsOnMyConfirmation(duel: DuelDto): boolean {
  return (
    duel.status === "preparing" &&
    duel.me.selected &&
    !duel.me.confirmed &&
    duel.myTeam.confirmedCount + 1 >= duel.participantCount &&
    duel.opponent.confirmedCount >= duel.participantCount
  );
}

/** Échéance ou date clé d'une carte de duel : libellé, valeur, et délai restant s'il y a lieu. */
export interface DuelCardMoment {
  label: string;
  value: string;
  /** « dans 2j:23h:05m » sous la date d'une échéance à venir ; sinon `null`. */
  remaining: string | null;
}

/** Échéance ou date clé, sur la carte d'un duel : « Réponse attendue avant le » / date. */
export function duelCardMoment(duel: DuelDto, now: number): DuelCardMoment {
  const at = (label: string, date: string): DuelCardMoment => ({
    label,
    value: formatDuelMoment(date, now),
    remaining: null,
  });
  const until = (label: string, date: string): DuelCardMoment => ({
    ...at(label, date),
    remaining: `dans ${formatDuelRemaining(Date.parse(date) - now)}`,
  });

  switch (duel.status) {
    case "proposed":
      return until("Réponse attendue avant le", duel.pendingUntil);
    case "preparing":
      return until("Départ au plus tard le", duel.pendingUntil);
    case "active":
      return {
        label: "Fin de la compétition",
        value: `dans ${formatDuelRemaining(Date.parse(duel.competitionEndsAt) - now)}`,
        remaining: null,
      };
    case "syncing":
      return at("Synchronisation jusqu’au", duel.syncEndsAt);
    case "closed":
      return at("Terminé le", duel.finishedAt);
    case "declined":
      return at("Refusé le", duel.finishedAt);
    case "cancelled":
      return at("Annulé le", duel.finishedAt);
  }
}

/** Ce que le duel attend de moi : répondre, confirmer ma place ou compléter la sélection. */
export type DuelExpectedAction = "answer" | "confirm" | "select";

export function duelExpectedAction(duel: DuelDto): DuelExpectedAction | null {
  if (duel.status === "proposed") {
    return duel.myTeam.side === "challenged" && duel.me.role === "captain"
      ? "answer"
      : null;
  }
  if (duel.status !== "preparing") return null;
  if (duel.me.selected && !duel.me.confirmed) return "confirm";
  if (
    duel.me.role === "captain" &&
    duel.myTeam.selectedCount < duel.participantCount
  ) {
    return "select";
  }
  return null;
}

const CARD_ACTION_LABELS: Record<DuelExpectedAction, string> = {
  answer: "Répondre au duel",
  confirm: "Confirmer ma participation",
  select: "Compléter la sélection",
};

/**
 * Libellé du bouton d'une carte : l'action attendue de moi (répondre, confirmer, sélectionner),
 * sinon « Voir le duel ». Le bouton ouvre le détail directement sur cette action.
 */
export function duelCardAction(duel: DuelDto): string {
  const expected = duelExpectedAction(duel);
  return expected === null ? "Voir le duel" : CARD_ACTION_LABELS[expected];
}

/** Ma situation, sur la carte : confirmation donnée, puis contribution individuelle. */
export function duelPersonalNote(duel: DuelDto): string | null {
  if (duel.status === "preparing" && duel.me.confirmed) {
    return "Tu as confirmé ta participation.";
  }
  if (duel.me.contributionMeters !== null) {
    return `Ta contribution individuelle : ${formatDistanceKm(duel.me.contributionMeters)}`;
  }
  return null;
}

/** Situation du duel, en une phrase, en tête de son détail. */
export function duelSummary(duel: DuelDto): string {
  const opponent = duel.opponent.name;
  switch (duel.status) {
    case "proposed":
      if (duel.myTeam.side === "challenger") {
        return `Ton équipe a défié l’équipe ${opponent} : son capitaine doit accepter ou refuser le duel.`;
      }
      return duel.me.role === "captain"
        ? `L’équipe ${opponent} défie ton équipe : à toi d’accepter ou de refuser le duel.`
        : `L’équipe ${opponent} défie ton équipe : ton capitaine doit accepter ou refuser le duel.`;
    case "preparing":
      return `Chaque capitaine sélectionne ses participants, puis chacun confirme lui-même sa participation. Le duel commence quand chaque équipe compte ${formatConfirmedParticipants(duel.participantCount)}.`;
    case "active":
      return `Compétition en cours : chaque sortie de ${teamSportNoun(duel.sport)} d’un participant s’ajoute au total de son équipe.`;
    case "syncing":
      return "La compétition est finie. Une sortie faite hors ligne pendant la compétition compte encore si elle est envoyée avant la date limite.";
    case "closed":
      return "Duel terminé : les distances sont figées.";
    case "declined":
      return duel.myTeam.side === "challenged"
        ? "Ton équipe a refusé ce duel."
        : `L’équipe ${opponent} a refusé ce duel.`;
    case "cancelled":
      return "Ce duel a été annulé avant son départ.";
  }
}

export interface DuelTimelineRow {
  label: string;
  value: string;
  /** Étape de la frise (0 Proposé, 1 Préparation, 2 En cours, 3 Fini) sous laquelle l'afficher. */
  step: number;
  /** Libellé qui redit le titre de l'étape (« Proposé le » sous « Proposé ») : lu, pas affiché. */
  quiet?: true;
}

const stepDate = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const stepTime = new Intl.DateTimeFormat("fr-FR", {
  hour: "2-digit",
  minute: "2-digit",
});

/** Date courte des étapes du duel, en heure locale : « 12/12/2026 02:40 ». */
export function formatDuelStepMoment(at: string): string {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return "date inconnue";
  return `${stepDate.format(date)} ${stepTime.format(date)}`;
}

/** Dates clés du détail d'un duel, en heure locale, avec le temps restant. */
export function duelTimeline(duel: DuelDto, now: number): DuelTimelineRow[] {
  const moment = (at: string) => formatDuelStepMoment(at);
  const until = (at: string) =>
    `${moment(at)} (dans ${formatDuelRemaining(Date.parse(at) - now)})`;

  switch (duel.status) {
    case "proposed":
      return [
        {
          label: "Proposé le",
          value: moment(duel.createdAt),
          step: 0,
          quiet: true,
        },
        {
          label: "Réponse attendue avant le",
          value: until(duel.pendingUntil),
          step: 0,
        },
      ];
    case "preparing":
      return [
        {
          label: "Proposé le",
          value: moment(duel.createdAt),
          step: 0,
          quiet: true,
        },
        ...(duel.answeredAt === null
          ? []
          : [{ label: "Accepté le", value: moment(duel.answeredAt), step: 1 }]),
        {
          label: "Départ au plus tard le",
          value: until(duel.pendingUntil),
          step: 1,
        },
      ];
    case "active":
      return [
        { label: "Départ", value: moment(duel.startsAt), step: 2 },
        {
          label: "Fin de la compétition",
          value: moment(duel.competitionEndsAt),
          step: 2,
        },
        {
          label: "Temps restant",
          value: formatDuelRemaining(Date.parse(duel.competitionEndsAt) - now),
          step: 2,
        },
        {
          label: "Fin de la synchronisation",
          value: moment(duel.syncEndsAt),
          step: 2,
        },
      ];
    case "syncing":
      return [
        {
          label: "Fin de la compétition",
          value: moment(duel.competitionEndsAt),
          step: 2,
        },
        {
          label: "Date limite de synchronisation",
          value: until(duel.syncEndsAt),
          step: 2,
        },
      ];
    case "closed":
      return [
        {
          label: "Compétition",
          value: `du ${moment(duel.startsAt)} au ${moment(duel.competitionEndsAt)}`,
          step: 2,
        },
        {
          label: "Terminé le",
          value: moment(duel.finishedAt),
          step: 3,
          quiet: true,
        },
      ];
    case "declined":
      return [
        {
          label: "Proposé le",
          value: moment(duel.createdAt),
          step: 0,
          quiet: true,
        },
        {
          label: "Refusé le",
          value: moment(duel.finishedAt),
          step: 1,
          quiet: true,
        },
      ];
    case "cancelled":
      return [
        {
          label: "Proposé le",
          value: moment(duel.createdAt),
          step: 0,
          quiet: true,
        },
        {
          label: "Annulé le",
          value: moment(duel.finishedAt),
          step: duel.answeredAt ? 2 : 1,
          quiet: true,
        },
      ];
  }
}
